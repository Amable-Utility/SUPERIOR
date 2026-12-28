//! The player's own code during a flight: a small language that is run many times a second.
//!
//! It has values, sums, `if` and commands. It has no loops and reaches nothing outside the flight, so a run always
//! ends and does the same every time.

use crate::rules::Seen;

/// Runs a second.
pub const RATE: u64 = 40;
const LONGEST: usize = 20_000;
const MOST_LINES: usize = 500;
const DEEPEST: usize = 40;

/// What the code can read, in the units players see.
const INPUTS: [&str; 14] = [
    "time",
    "height",
    "climb",
    "speed",
    "mach",
    "air_push",
    "g_force",
    "propellant",
    "since_burnout",
    "since_staging",
    "since_top",
    "throttle",
    "brakes",
    "step",
];
/// What it can set.
const OUTPUTS: [&str; 5] = ["throttle", "brakes", "spin", "hold_speed", "turn_round_at"];
const COMMANDS: [&str; 7] = ["ignite", "shutdown", "stage", "parachute", "land", "legs", "end_flight"];
/// Name, and how many values it takes.
const FUNCTIONS: [(&str, usize); 13] = [
    ("abs", 1),
    ("sqrt", 1),
    ("exp", 1),
    ("ln", 1),
    ("sin", 1),
    ("cos", 1),
    ("tan", 1),
    ("atan", 1),
    ("round", 1),
    ("sign", 1),
    ("min", 2),
    ("max", 2),
    ("limit", 3),
];

#[derive(Clone, Debug)]
enum Sum {
    Number(f64),
    Input(usize),
    Own(usize),
    Not(Box<Sum>),
    Minus(Box<Sum>),
    Two(Op, Box<Sum>, Box<Sum>),
    Call(usize, Vec<Sum>),
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Op {
    Add,
    Take,
    Times,
    Over,
    Power,
    Less,
    More,
    AtMost,
    AtLeast,
    Same,
    Other,
    And,
    Or,
}

#[derive(Clone, Debug)]
enum Line {
    Set(usize, Sum),
    Out(usize, Sum),
    /// Number of the command, and its own number among all command lines.
    Do(usize, usize),
    If(Sum, Vec<Line>, Vec<Line>),
}

/// What a run wants done.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Wish {
    Throttle(f64),
    Brakes(f64),
    /// Degrees a second.
    Spin(f64),
    HoldSpeed(f64),
    TopAt(f64),
    Ignite,
    Shutdown,
    Stage,
    Parachute,
    Land,
    Legs,
    End,
}

#[derive(Clone, Debug, Default)]
pub struct Code {
    lines: Vec<Line>,
    /// The player's own values. They stay from one run to the next and begin at 0.
    values: Vec<f64>,
    /// Which command lines the last run came by.
    came_by: Vec<bool>,
    lights: bool,
}

struct Reader<'a> {
    tokens: Vec<&'a str>,
    at: usize,
    line: usize,
    names: Vec<String>,
    deep: usize,
}

fn split(text: &str) -> Result<Vec<&str>, String> {
    let mut out = vec![];
    let b = text.as_bytes();
    let mut i = 0;
    while i < b.len() {
        let start = i;
        let c = b[i];
        if c.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        if c.is_ascii_digit() || (c == b'.' && b.get(i + 1).is_some_and(u8::is_ascii_digit)) {
            while i < b.len() && (b[i].is_ascii_digit() || b[i] == b'.') {
                i += 1;
            }
            let sign = b.get(i + 1).is_some_and(|&c| c == b'-' || c == b'+');
            let digits = b.get(i + 1 + usize::from(sign)).is_some_and(u8::is_ascii_digit);
            if i < b.len() && (b[i] == b'e' || b[i] == b'E') && digits {
                i += 1 + usize::from(sign);
                while i < b.len() && b[i].is_ascii_digit() {
                    i += 1;
                }
            }
        } else if c.is_ascii_alphabetic() || c == b'_' {
            while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == b'_') {
                i += 1;
            }
        } else if b"<>=!".contains(&c) && b.get(i + 1) == Some(&b'=') {
            i += 2;
        } else if b"+-*/^()<>=,".contains(&c) {
            i += 1;
        } else {
            let sign = text[start..].chars().next().unwrap_or(' ');
            return Err(format!("\"{sign}\" does not belong there"));
        }
        out.push(&text[start..i]);
    }
    Ok(out)
}

impl Reader<'_> {
    fn peek(&self) -> Option<&str> {
        self.tokens.get(self.at).copied()
    }

    fn take(&mut self, want: &str) -> bool {
        let yes = self.peek() == Some(want);
        self.at += usize::from(yes);
        yes
    }

    fn want(&mut self, what: &str) -> Result<(), String> {
        if self.take(what) { Ok(()) } else { Err(format!("\"{what}\" is missing")) }
    }

    /// Lowest first: or, and, comparing, plus and minus, times and over.
    fn sum(&mut self, level: usize) -> Result<Sum, String> {
        const LEVELS: [&[(&str, Op)]; 5] = [
            &[("or", Op::Or)],
            &[("and", Op::And)],
            &[
                ("<", Op::Less),
                (">", Op::More),
                ("<=", Op::AtMost),
                (">=", Op::AtLeast),
                ("==", Op::Same),
                ("!=", Op::Other),
            ],
            &[("+", Op::Add), ("-", Op::Take)],
            &[("*", Op::Times), ("/", Op::Over)],
        ];
        let Some(here) = LEVELS.get(level) else { return self.sign() };
        let mut a = self.sum(level + 1)?;
        let mut long = 0;
        while let Some(&(_, op)) = here.iter().find(|(name, _)| self.peek() == Some(name)) {
            self.at += 1;
            long += 1;
            if long > 200 {
                return Err("this line is too long".into());
            }
            a = Sum::Two(op, Box::new(a), Box::new(self.sum(level + 1)?));
        }
        Ok(a)
    }

    fn sign(&mut self) -> Result<Sum, String> {
        self.deep += 1;
        if self.deep > DEEPEST {
            return Err("there are too many brackets inside each other".into());
        }
        let out = if self.take("-") {
            Sum::Minus(Box::new(self.sign()?))
        } else if self.take("not") {
            Sum::Not(Box::new(self.sum(2)?))
        } else {
            let a = self.one()?;
            if self.take("^") { Sum::Two(Op::Power, Box::new(a), Box::new(self.sign()?)) } else { a }
        };
        self.deep -= 1;
        Ok(out)
    }

    fn one(&mut self) -> Result<Sum, String> {
        let Some(&t) = self.tokens.get(self.at) else { return Err("the line ends too early".into()) };
        self.at += 1;
        if t == "(" {
            let a = self.sum(0)?;
            self.want(")")?;
            return Ok(a);
        }
        if t.starts_with(|c: char| c.is_ascii_digit() || c == '.') {
            let x = t.parse::<f64>().ok().filter(|x| x.is_finite());
            return x.map(Sum::Number).ok_or_else(|| format!("\"{t}\" is not a number"));
        }
        if !t.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_') {
            return Err(format!("\"{t}\" does not belong there"));
        }
        if self.take("(") {
            let Some(k) = FUNCTIONS.iter().position(|f| f.0 == t) else {
                return Err(format!("there is no function called \"{t}\""));
            };
            let mut args = vec![self.sum(0)?];
            while self.take(",") {
                args.push(self.sum(0)?);
            }
            self.want(")")?;
            let n = FUNCTIONS[k].1;
            if args.len() != n {
                return Err(format!("{t} needs {n} value{}", if n == 1 { "" } else { "s" }));
            }
            return Ok(Sum::Call(k, args));
        }
        match t {
            "yes" => return Ok(Sum::Number(1.0)),
            "no" => return Ok(Sum::Number(0.0)),
            "pi" => return Ok(Sum::Number(core::f64::consts::PI)),
            _ => {}
        }
        if let Some(k) = INPUTS.iter().position(|n| *n == t) {
            return Ok(Sum::Input(k));
        }
        let own = self.names.iter().position(|n| n == t);
        own.map(Sum::Own).ok_or_else(|| format!("nothing is called \"{t}\""))
    }

    fn done(&self) -> Result<(), String> {
        self.peek().map_or(Ok(()), |t| Err(format!("\"{t}\" does not belong there")))
    }
}

impl Code {
    /// Read it. What is wrong comes back in plain words, with the line.
    pub fn read(text: &str) -> Result<Self, String> {
        if text.len() > LONGEST || text.lines().count() > MOST_LINES {
            return Err(format!("the code may have at most {MOST_LINES} lines"));
        }
        let lines: Vec<(usize, &str)> = text
            .lines()
            .enumerate()
            .map(|(i, l)| (i + 1, l.split('#').next().unwrap_or("").trim()))
            .filter(|l| !l.1.is_empty())
            .collect();
        let bad = |line: usize, e: String| format!("line {line} of the code: {e}");
        let mut r = Reader { tokens: vec![], at: 0, line: 0, names: vec![], deep: 0 };
        // Every value that is set somewhere is known everywhere.
        for (n, l) in &lines {
            let t = split(l).map_err(|e| bad(*n, e))?;
            if t.len() > 1 && t[1] == "=" && !OUTPUTS.contains(&t[0]) && !r.names.iter().any(|x| x == t[0]) {
                let known = INPUTS.contains(&t[0])
                    || FUNCTIONS.iter().any(|f| f.0 == t[0])
                    || ["if", "else", "end", "and", "or", "not", "yes", "no", "pi"].contains(&t[0]);
                if known || !t[0].starts_with(|c: char| c.is_ascii_alphabetic() || c == '_') {
                    return Err(bad(*n, format!("\"{}\" cannot be set", t[0])));
                }
                r.names.push(t[0].to_string());
            }
        }
        let mut out = Self { values: vec![0.0; r.names.len()], ..Self::default() };
        let mut at = 0;
        out.lines = out.block(&lines, &mut at, &mut r, 0).map_err(|e| bad(r.line, e))?;
        if let Some((n, _)) = lines.get(at) {
            return Err(bad(*n, "this \"end\" or \"else\" has no \"if\"".into()));
        }
        Ok(out)
    }

    fn block<'a>(
        &mut self,
        lines: &[(usize, &'a str)],
        at: &mut usize,
        r: &mut Reader<'a>,
        deep: usize,
    ) -> Result<Vec<Line>, String> {
        let mut out = vec![];
        while let Some(&(n, l)) = lines.get(*at) {
            r.line = n;
            (r.tokens, r.at, r.deep) = (split(l)?, 0, 0);
            let first = r.tokens[0];
            if first == "end" || first == "else" {
                break;
            }
            *at += 1;
            if first == "if" {
                if deep >= DEEPEST {
                    return Err("there are too many ifs inside each other".into());
                }
                r.at = 1;
                let when = r.sum(0)?;
                r.done()?;
                let yes = self.block(lines, at, r, deep + 1)?;
                let mut no = vec![];
                if let Some((n, l)) = lines.get(*at)
                    && l.starts_with("else")
                {
                    r.line = *n;
                    if *l != "else" {
                        return Err("\"else\" stands on a line of its own".into());
                    }
                    *at += 1;
                    no = self.block(lines, at, r, deep + 1)?;
                }
                match lines.get(*at) {
                    Some((_, "end")) => *at += 1,
                    _ => {
                        r.line = n;
                        return Err("this \"if\" has no \"end\"".into());
                    }
                }
                out.push(Line::If(when, yes, no));
            } else if r.tokens.get(1) == Some(&"=") {
                r.at = 2;
                let s = r.sum(0)?;
                r.done()?;
                let own = || r.names.iter().position(|x| x == first);
                match OUTPUTS.iter().position(|x| *x == first) {
                    Some(k) => out.push(Line::Out(k, s)),
                    None => out.push(Line::Set(own().ok_or("this cannot be set")?, s)),
                }
            } else if let Some(k) = COMMANDS.iter().position(|c| *c == first) {
                r.at = 1;
                if r.take("(") {
                    r.want(")")?;
                }
                r.done()?;
                self.lights |= first == "ignite";
                out.push(Line::Do(k, self.came_by.len()));
                self.came_by.push(false);
            } else {
                return Err(format!(
                    "\"{first}\" is no command. A line sets a value with =, begins with if, or is one of: {}",
                    COMMANDS.join(", ")
                ));
            }
        }
        Ok(out)
    }

    /// Whether it could light an engine later.
    pub fn may_light(&self) -> bool {
        self.lights
    }

    /// One run. A command acts when the code comes to it anew, not as long as it keeps coming by.
    pub fn run(&mut self, seen: &Seen, throttle: f64, brakes: f64) -> Vec<Wish> {
        let ago = |t: Option<f64>| t.unwrap_or(-1.0);
        let inputs = [
            seen.time_s,
            seen.height_m,
            seen.climb_m_s,
            seen.speed_m_s,
            seen.mach,
            seen.pressure_pa / 1000.0,
            seen.felt_g,
            100.0 * seen.propellant,
            ago(seen.since_burnout_s),
            ago(seen.since_staging_s),
            ago(seen.since_top_s),
            100.0 * throttle,
            100.0 * brakes,
            1.0 / RATE as f64,
        ];
        let mut now = vec![false; self.came_by.len()];
        let mut out = vec![];
        let lines = std::mem::take(&mut self.lines);
        self.go(&lines, &inputs, &mut now, &mut out);
        self.lines = lines;
        self.came_by = now;
        out
    }

    fn go(&mut self, lines: &[Line], inputs: &[f64], now: &mut [bool], out: &mut Vec<Wish>) {
        for l in lines {
            match l {
                Line::Set(k, s) => {
                    let x = s.work(inputs, &self.values);
                    // A division by nothing must not spoil what comes after.
                    if x.is_finite() {
                        self.values[*k] = x;
                    }
                }
                Line::Out(k, s) => {
                    let x = s.work(inputs, &self.values);
                    if !x.is_finite() {
                        continue;
                    }
                    out.push(match k {
                        0 => Wish::Throttle((x / 100.0).clamp(0.0, 1.0)),
                        1 => Wish::Brakes((x / 100.0).clamp(0.0, 1.0)),
                        2 => Wish::Spin(x.clamp(-3600.0, 3600.0)),
                        3 => Wish::HoldSpeed(x),
                        _ => Wish::TopAt(x),
                    });
                }
                Line::Do(k, line) => {
                    now[*line] = true;
                    if !self.came_by[*line] {
                        out.push(
                            [
                                Wish::Ignite,
                                Wish::Shutdown,
                                Wish::Stage,
                                Wish::Parachute,
                                Wish::Land,
                                Wish::Legs,
                                Wish::End,
                            ][*k],
                        );
                    }
                }
                Line::If(when, yes, no) => {
                    let part = if truth(when.work(inputs, &self.values)) { yes } else { no };
                    self.go(part, inputs, now, out);
                }
            }
        }
    }
}

fn truth(x: f64) -> bool {
    x != 0.0 && !x.is_nan()
}

impl Sum {
    fn work(&self, inputs: &[f64], own: &[f64]) -> f64 {
        let yes = |b: bool| f64::from(u8::from(b));
        match self {
            Sum::Number(x) => *x,
            Sum::Input(k) => inputs[*k],
            Sum::Own(k) => own[*k],
            Sum::Not(a) => yes(!truth(a.work(inputs, own))),
            Sum::Minus(a) => -a.work(inputs, own),
            Sum::Two(op, a, b) => {
                let (a, b) = (a.work(inputs, own), b.work(inputs, own));
                match op {
                    Op::Add => a + b,
                    Op::Take => a - b,
                    Op::Times => a * b,
                    Op::Over => a / b,
                    Op::Power => libm::pow(a, b),
                    Op::Less => yes(a < b),
                    Op::More => yes(a > b),
                    Op::AtMost => yes(a <= b),
                    Op::AtLeast => yes(a >= b),
                    Op::Same => yes(a == b),
                    Op::Other => yes(a != b),
                    Op::And => yes(truth(a) && truth(b)),
                    Op::Or => yes(truth(a) || truth(b)),
                }
            }
            Sum::Call(k, args) => {
                let x = |i: usize| args[i].work(inputs, own);
                match FUNCTIONS[*k].0 {
                    "abs" => x(0).abs(),
                    "sqrt" => libm::sqrt(x(0)),
                    "exp" => libm::exp(x(0)),
                    "ln" => libm::log(x(0)),
                    "sin" => libm::sin(x(0).to_radians()),
                    "cos" => libm::cos(x(0).to_radians()),
                    "tan" => libm::tan(x(0).to_radians()),
                    "atan" => libm::atan(x(0)).to_degrees(),
                    "round" => libm::round(x(0)),
                    "sign" => {
                        let a = x(0);
                        yes(a > 0.0) - yes(a < 0.0)
                    }
                    "min" => x(0).min(x(1)),
                    "max" => x(0).max(x(1)),
                    _ => x(0).min(x(2)).max(x(1)),
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seen(height_m: f64, climb_m_s: f64) -> Seen {
        Seen { height_m, climb_m_s, propellant: 0.5, ..Seen::default() }
    }

    #[test]
    fn it_works_out_sums_and_keeps_values() {
        let mut c = Code::read(
            "# count the runs\nn = n + 1\nif n == 3 and not (height < 10)\n  throttle = 2 + 3 * 4 ^ 2 # 50\nelse\n  throttle = -limit(-90, -80, 0)\nend",
        )
        .unwrap();
        let s = seen(100.0, 0.0);
        assert_eq!(c.run(&s, 1.0, 0.0), [Wish::Throttle(0.8)]);
        assert_eq!(c.run(&s, 1.0, 0.0), [Wish::Throttle(0.8)]);
        assert_eq!(c.run(&s, 1.0, 0.0), [Wish::Throttle(0.5)]);
    }

    #[test]
    fn a_command_acts_once_each_time_the_code_comes_to_it() {
        let mut c = Code::read("if height > 100\n stage\nend").unwrap();
        let mut count = |h| c.run(&seen(h, 0.0), 1.0, 0.0).len();
        assert_eq!([50.0, 150.0, 200.0, 50.0, 150.0].map(&mut count), [0, 1, 0, 0, 1]);
    }

    #[test]
    fn mistakes_come_with_their_line() {
        for (text, line, word) in [
            ("throttle = ", 1, "early"),
            ("a = 1\n\nb = c + 1", 3, "nothing is called"),
            ("if height > 3\n legs", 1, "no \"end\""),
            ("end", 1, "no \"if\""),
            ("fly", 1, "no command"),
            ("time = 3", 1, "cannot be set"),
            ("a = min(1)", 1, "needs 2 values"),
            ("a = 1 $ 2", 1, "does not belong"),
            ("a = 1 2", 1, "does not belong"),
            ("a = (1 + 2", 1, "missing"),
        ] {
            let e = Code::read(text).unwrap_err();
            assert!(e.starts_with(&format!("line {line} ")) && e.contains(word), "{text}: {e}");
        }
        let deep = format!("a = {}1{}", "(".repeat(5000), ")".repeat(5000));
        assert!(Code::read(&deep).unwrap_err().contains("too many brackets"));
        assert!(Code::read(&"if yes\n".repeat(300)).unwrap_err().contains("too many ifs"));
        // Nothing impossible gets out.
        let mut c = Code::read("a = 1 / 0\nthrottle = a\nbrakes = 0 / 0").unwrap();
        assert_eq!(c.run(&seen(1.0, 1.0), 1.0, 0.0), [Wish::Throttle(0.0)]);
    }
}
