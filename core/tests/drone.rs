//! The drone against textbook answers and plain common sense.

use superior_core::body::{Load, State, Tensor, step};
use superior_core::breakup::{How, Solid};
use superior_core::drone::{DT, Drone, Event, Flight, Loading, Look, Mode, Order, Phase, Sticks};
use superior_core::environment::Environment;
use superior_core::math::{Quat, Vec3, vec3};

fn loading() -> Loading {
    Loading { battery: "long".into(), battery_at: [0.0, 0.01], cargo_kg: 0.0, cargo_at: [0.0, 0.0] }
}
fn flight(l: &Loading, wind: &str) -> Flight {
    Flight::new(Drone::new(l).unwrap(), Environment::earth(wind, 3.0).unwrap(), 28.6, -80.6)
}
fn close(got: f64, want: f64, rel: f64) {
    assert!((got - want).abs() <= rel * want.abs(), "got {got}, want {want}");
}
const HANDS_OFF: Sticks = Sticks { throttle: 0.0, yaw: 0.0, pitch: 0.0, roll: 0.0 };

fn fly(f: &mut Flight, seconds: f64, s: Sticks, m: Mode) -> Look {
    f.run(seconds, s, m);
    f.look()
}
/// In the air and still.
fn hovering(l: &Loading, wind: &str) -> (Flight, Look) {
    let mut f = flight(l, wind);
    f.order(Order::TakeOff);
    let look = fly(&mut f, 12.0, HANDS_OFF, Mode::Steady);
    assert_eq!(look.phase, Phase::Flying, "{:?}", look.events);
    (f, look)
}

/// A body of any shape keeps its turning momentum and energy when nothing acts on it.
#[test]
fn a_lopsided_body_tumbles_correctly() {
    let rows = [vec3(2.0, 0.3, -0.2), vec3(0.3, 1.0, 0.1), vec3(-0.2, 0.1, 3.0)];
    let i = |w: Vec3| vec3(rows[0].dot(w), rows[1].dot(w), rows[2].dot(w));
    let mut s = State {
        position: Vec3::ZERO,
        velocity: Vec3::ZERO,
        attitude: Quat::IDENTITY,
        spin: vec3(0.4, 3.0, 0.2),
    };
    let (l0, e0) = (s.attitude.rotate(i(s.spin)), s.spin.dot(i(s.spin)));
    for _ in 0..240 * 60 {
        s = step(&s, DT, 0.0, |_, _| Load {
            force: Vec3::ZERO,
            torque: Vec3::ZERO,
            gravity: Vec3::ZERO,
            inertia: Tensor::new(5.0, rows),
        });
    }
    assert!((s.attitude.rotate(i(s.spin)) - l0).norm() < 1e-5 * l0.norm());
    close(s.spin.dot(i(s.spin)), e0, 1e-5);
}

/// The two coefficients the rotor was built from come back out, and thrust and power scale as they must.
#[test]
fn a_fan_gives_back_its_measured_numbers() {
    let d = Drone::new(&loading()).unwrap();
    let (density, size) = (1.225, 0.33_f64);
    for turns in [30.0, 60.0, 90.0] {
        let b = d.blow(density, turns * 2.0 * std::f64::consts::PI, 0.0, 0.0, 1.0);
        close(b.thrust, 0.112 * density * turns * turns * size.powi(4), 1e-3);
        close(b.power, 0.048 * density * turns.powi(3) * size.powi(5), 1e-3);
    }
}

#[test]
fn a_fan_behaves_in_moving_air_as_real_ones_do() {
    let d = Drone::new(&loading()).unwrap();
    let w = 350.0;
    let b = |climb, side, near| d.blow(1.225, w, climb, side, near);
    let still = b(0.0, 0.0, 1.0);
    assert!(b(3.0, 0.0, 1.0).thrust < still.thrust, "climbing leaves less thrust");
    assert!(b(-1.0, 0.0, 1.0).thrust > still.thrust, "sinking gives more");
    assert!(b(0.0, 8.0, 1.0).thrust > still.thrust, "moving sideways brings fresh air");
    assert!(b(0.0, 0.0, 0.8).thrust > still.thrust, "the ground helps");
    // No less than physics allows: ideal power is thrust times the speed of the air pushed down.
    let area = std::f64::consts::PI * 0.165 * 0.165;
    assert!(still.power > still.thrust * (still.thrust / (2.0 * 1.225 * area)).sqrt());
}

#[test]
fn it_weighs_what_its_parts_weigh() {
    let mut l = loading();
    let r = Drone::new(&l).unwrap().report(1.225);
    close(r.weights.iter().map(|w| w.kg).sum(), r.mass_kg, 1e-9);
    assert!((1.5..2.5).contains(&r.mass_kg), "{}", r.mass_kg);
    // A weight of m at x moves the balance point by m x / total.
    l.cargo_kg = 1.0;
    l.cargo_at = [0.1, 0.0];
    let c = Drone::new(&l).unwrap().report(1.225);
    close(c.mass_kg, r.mass_kg + 1.0, 1e-9);
    close(c.balance_m[0], 0.1 / c.mass_kg, 1e-9);
}

/// The flight itself must settle on the fan speeds and power worked out on paper. The flight controller is
/// never told where the weight is.
#[test]
fn uneven_weight_makes_the_near_fans_work_harder() {
    for (kg, x, z) in [(0.0, 0.0, 0.0), (0.6, 0.1, 0.0), (0.8, -0.08, 0.1), (1.0, 0.0, -0.12)] {
        let l = Loading { cargo_kg: kg, cargo_at: [x, z], ..loading() };
        let (f, look) = hovering(&l, "calm");
        let paper = f.drone.report(1.2247);
        for i in 0..4 {
            close(look.fans[i].rpm, paper.fans[i].rpm, 0.006);
        }
        close(look.battery.watts, paper.hover_w, 0.04);
        assert!((look.height_m - 1.5).abs() < 0.1 && look.speed_m_s < 0.05, "{look:?}");
        if x > 0.0 {
            assert!(look.fans[0].rpm > 1.1 * look.fans[2].rpm);
        }
    }
}

#[test]
fn the_sticks_do_what_a_real_transmitter_does() {
    for mode in [Mode::Steady, Mode::Tilt] {
        let push = |s: Sticks| {
            let (mut f, before) = hovering(&loading(), "calm");
            // At once: a moment later the other fans already catch the lean.
            let soon = fly(&mut f, 0.05, s, mode);
            (before, soon, fly(&mut f, 1.5, s, mode))
        };
        // Facing north: forward is north (-z), right is east (+x). Fans: front right, back left, front left, back right.
        let (_, fans, after) = push(Sticks { pitch: 1.0, ..HANDS_OFF });
        assert!(fans.fans[1].rpm > fans.fans[0].rpm && fans.fans[3].rpm > fans.fans[2].rpm, "back fans push");
        assert!(after.velocity.z < -4.0 && after.velocity.x.abs() < 0.3, "{after:?}");
        let (_, fans, after) = push(Sticks { roll: 1.0, ..HANDS_OFF });
        assert!(fans.fans[1].rpm > fans.fans[0].rpm && fans.fans[2].rpm > fans.fans[3].rpm, "left fans push");
        assert!(after.velocity.x > 4.0 && after.velocity.z.abs() < 0.3, "{after:?}");
        let (_, fans, after) = push(Sticks { yaw: 1.0, ..HANDS_OFF });
        assert!(
            fans.fans[0].rpm > fans.fans[2].rpm && fans.fans[1].rpm > fans.fans[3].rpm,
            "one pair speeds up"
        );
        assert!((60.0..240.0).contains(&after.heading_deg), "turns right: {}", after.heading_deg);
        let (before, fans, after) = push(Sticks { throttle: 1.0, ..HANDS_OFF });
        assert!((0..4).all(|i| fans.fans[i].rpm > before.fans[i].rpm), "all speed up");
        assert!(after.climb_m_s > 4.0, "{after:?}");
    }
}

#[test]
fn let_go_and_it_stays_where_it_is() {
    for wind in ["calm", "light", "jet_stream"] {
        let (mut f, _) = hovering(&loading(), wind);
        fly(&mut f, 3.0, Sticks { throttle: 1.0, pitch: 1.0, yaw: 0.3, roll: 0.0 }, Mode::Steady);
        let a = fly(&mut f, 8.0, HANDS_OFF, Mode::Steady);
        let b = fly(&mut f, 10.0, HANDS_OFF, Mode::Steady);
        assert!((a.position - b.position).norm() < 0.3, "{wind}: {:?} {:?}", a.position, b.position);
        assert!(b.speed_m_s < 0.1, "{wind}: {}", b.speed_m_s);
    }
}

/// Without position hold the wind carries it away, as it does a real one.
#[test]
fn in_tilt_mode_it_drifts_with_the_wind() {
    let (mut f, _) = hovering(&loading(), "jet_stream");
    let l = fly(&mut f, 20.0, HANDS_OFF, Mode::Tilt);
    assert!(l.speed_m_s > 2.0 && l.lean_deg < 2.0, "{l:?}");
}

#[test]
fn manual_mode_flips_and_does_not_level_itself() {
    let (mut f, _) = hovering(&loading(), "calm");
    fly(&mut f, 8.0, Sticks { throttle: 1.0, ..HANDS_OFF }, Mode::Steady);
    fly(&mut f, 0.25, Sticks { roll: 1.0, ..HANDS_OFF }, Mode::Manual);
    let l = fly(&mut f, 0.5, HANDS_OFF, Mode::Manual);
    assert!(l.lean_deg > 40.0, "{l:?}");
    // Back to steady, it catches itself.
    let l = fly(&mut f, 6.0, HANDS_OFF, Mode::Steady);
    assert!(l.phase == Phase::Flying && l.lean_deg < 2.0, "{l:?}");
}

#[test]
fn it_takes_off_lands_and_stands_still() {
    let mut f = flight(&loading(), "light");
    let l = fly(&mut f, 5.0, HANDS_OFF, Mode::Steady);
    assert!(l.phase == Phase::Off && l.position.x.abs() < 0.01 && l.height_m < 0.01, "{l:?}");
    f.order(Order::Start);
    let l = fly(&mut f, 2.0, HANDS_OFF, Mode::Steady);
    assert!(l.phase == Phase::Idle && l.height_m < 0.01, "{l:?}");
    let l = fly(&mut f, 3.0, Sticks { throttle: 0.6, ..HANDS_OFF }, Mode::Steady);
    assert!(l.phase == Phase::Flying && l.height_m > 1.0, "{l:?}");
    f.order(Order::Land);
    let l = fly(&mut f, 15.0, HANDS_OFF, Mode::Steady);
    assert!(l.phase == Phase::Off && l.lean_deg < 0.5 && l.height_m < 0.01, "{l:?}");
    assert!(l.events.contains(&Event::Landed) && l.battery.left < 1.0);
    // By hand: down until it stands, then hold the stick down to stop the fans.
    f.order(Order::TakeOff);
    fly(&mut f, 5.0, HANDS_OFF, Mode::Steady);
    let l = fly(&mut f, 8.0, Sticks { throttle: -1.0, ..HANDS_OFF }, Mode::Steady);
    assert!(l.phase == Phase::Off, "{l:?}");
}

fn climb_to(f: &mut Flight, height: f64) {
    while f.look().height_m < height {
        f.run(0.05, Sticks { throttle: 0.6, ..HANDS_OFF }, Mode::Steady);
    }
    f.run(3.0, HANDS_OFF, Mode::Steady);
}

#[test]
fn a_fall_breaks_it() {
    let (mut f, _) = hovering(&loading(), "calm");
    climb_to(&mut f, 20.0);
    let l = fly(&mut f, 12.0, Sticks { throttle: -1.0, roll: 0.3, ..HANDS_OFF }, Mode::Manual);
    assert_eq!(l.phase, Phase::Crashed);
    assert!(l.events.contains(&Event::HitGround), "{:?}", l.events);
    assert!(l.height_m < 0.6 && l.fans.iter().all(|x| x.rpm < 500.0), "{l:?}");
    let joints = l.joints.unwrap();
    assert!(joints.iter().filter(|j| j.broke).count() > 4);
    assert!(joints.iter().all(|j| j.broke == (j.load > j.limit)), "{joints:?}");
    // Thirteen or more pieces lie about, on the ground and near each other.
    let l = fly(&mut f, 20.0, HANDS_OFF, Mode::Steady);
    let pieces = l.pieces.unwrap();
    assert_eq!(pieces.len(), 19);
    assert!(pieces.iter().all(|p| (p.position - l.position).norm() < 40.0 && p.velocity.norm() < 0.05));
}

/// The harder it comes down, the more breaks. A firm landing breaks nothing.
#[test]
fn a_firm_landing_is_fine_and_a_hard_one_is_not() {
    let drop = |height: f64| {
        let (mut f, _) = hovering(&loading(), "calm");
        climb_to(&mut f, height);
        // An empty battery stops the fans.
        f.set_charge(0.0);
        let mut speed = 0.0;
        let l = loop {
            let l = fly(&mut f, 0.02, HANDS_OFF, Mode::Steady);
            if l.height_m < 0.02 {
                break fly(&mut f, 6.0, HANDS_OFF, Mode::Steady);
            }
            speed = -l.velocity.y;
        };
        let broken = l.joints.map_or(0, |j| j.iter().filter(|j| j.broke).count());
        println!("{height} m: {speed:.1} m/s, {broken} broken");
        broken
    };
    // Which joints go depends on how it happens to lie, so three falls are added up.
    let several = |all: [f64; 3]| all.map(drop).iter().sum::<usize>();
    assert!(several([2.0, 3.0, 4.0]) < several([15.0, 20.0, 30.0]));
    // Straight down as fast as the sticks allow, then on its legs with the fans still turning.
    let (mut f, _) = hovering(&loading(), "calm");
    climb_to(&mut f, 6.0);
    let l = fly(&mut f, 8.0, Sticks { throttle: -1.0, ..HANDS_OFF }, Mode::Steady);
    assert!(l.pieces.is_none() && l.phase != Phase::Crashed, "{:?}", l.events);
}

#[test]
fn blades_that_hit_a_tree_break_and_it_falls() {
    let (mut f, _) = hovering(&loading(), "calm");
    climb_to(&mut f, 3.0);
    f.surround(vec![Solid::Round {
        x: 0.0,
        z: -6.0,
        low: 0.0,
        high: 9.0,
        low_radius: 0.2,
        high_radius: 0.2,
    }]);
    let l = fly(&mut f, 10.0, Sticks { pitch: 0.4, ..HANDS_OFF }, Mode::Steady);
    assert!(l.phase == Phase::Crashed && l.events.contains(&Event::HitObject), "{:?}", l.events);
    let first = &l.joints.as_ref().unwrap()[0];
    assert!(first.broke && first.name.contains("propeller") && first.how == How::Twist, "{first:?}");
    assert!(l.position.z > -6.0 && l.height_m < 0.5, "{:?}", l.position);
}

/// It can stand on a roof and take off again.
#[test]
fn a_roof_carries_it() {
    let (mut f, start) = hovering(&loading(), "calm");
    climb_to(&mut f, 6.0);
    let p = start.position;
    f.surround(vec![Solid::Box { x: p.x, z: p.z, low: 0.0, high: 4.0, half_x: 3.0, half_z: 3.0, turn: 0.3 }]);
    f.order(Order::Land);
    let l = fly(&mut f, 12.0, HANDS_OFF, Mode::Steady);
    assert_eq!(l.phase, Phase::Off, "{:?}", l.events);
    assert!(l.pieces.is_none() && (l.height_m - 4.0).abs() < 0.05, "{}", l.height_m);
    f.order(Order::TakeOff);
    let l = fly(&mut f, 5.0, HANDS_OFF, Mode::Steady);
    assert!(l.phase == Phase::Flying && (l.height_m - 5.5).abs() < 0.2, "{} {:?}", l.height_m, l.events);
}

/// By hand: two M3 screws, 40 mm apart, hold an arm. Each shears at 0.577 x 800 MPa x 5.03 mm^2 = 2,322 N.
#[test]
fn joints_are_as_strong_as_their_screws() {
    let d = Drone::new(&Loading { cargo_kg: 0.5, ..loading() }).unwrap();
    let r = d.report(1.225);
    let find = |n: &str| r.joints.iter().find(|j| j.name == n).unwrap();
    close(find("Arm screws").holds.bend_nm[0], 2322.0 * 0.04, 0.002);
    assert_eq!(r.joints.len(), 7);
    // Full thrust must not break the blades that make it, nor the arms that carry it.
    assert!(find("Propeller blades").holds.pull_n > 1.5 * r.most_thrust_n);
    assert!(find("Arm screws").push_n > 5.0 * r.most_thrust_n);
}

/// Charge used, volts and time have to add up, and a full battery lasts long.
#[test]
fn the_battery_drains_slowly_and_honestly() {
    let (mut f, start) = hovering(&loading(), "calm");
    let paper = f.drone.report(1.2247);
    assert!(paper.hover_minutes > 40.0, "{} min, {} W", paper.hover_minutes, paper.hover_w);
    let l = fly(&mut f, 60.0, HANDS_OFF, Mode::Steady);
    close(l.battery.used_wh - start.battery.used_wh, paper.hover_w / 60.0, 0.03);
    // From full to landing by itself takes as long as promised.
    f.set_charge(0.21);
    let promised = fly(&mut f, 0.1, HANDS_OFF, Mode::Steady).battery.minutes.unwrap();
    let mut minutes = 0.0;
    let mut seen = Vec::new();
    while minutes < 60.0 {
        let l = fly(&mut f, 15.0, HANDS_OFF, Mode::Steady);
        minutes += 0.25;
        seen.extend(l.events);
        if l.phase == Phase::Off {
            break;
        }
    }
    close(minutes, promised, 0.08);
    assert!(seen.contains(&Event::BatteryLow) && seen.contains(&Event::LandingItself), "{seen:?}");
    // A heavier battery flies longer, but not in step with its size.
    let t = |id: &str| {
        Drone::new(&Loading { battery: id.into(), ..loading() }).unwrap().report(1.225).hover_minutes
    };
    assert!(t("small") < t("long") && t("long") < t("huge") && t("huge") < 1.5 * t("long"));
}

/// High up the air is thin: the same hover needs faster fans and more power.
#[test]
fn thin_air_makes_the_fans_turn_faster() {
    let d = Drone::new(&loading()).unwrap();
    let (low, high) = (d.report(1.225), d.report(0.8));
    close(high.fans[0].rpm / low.fans[0].rpm, (1.225_f64 / 0.8).sqrt(), 1e-9);
    assert!(high.hover_w > low.hover_w && high.hover_minutes < low.hover_minutes);
}

#[test]
fn impossible_loads_are_refused() {
    let bad = |l: Loading| Drone::new(&l).is_err();
    assert!(bad(Loading { battery: "fusion".into(), ..loading() }));
    assert!(bad(Loading { cargo_kg: 9.0, ..loading() }));
    assert!(bad(Loading { cargo_kg: f64::NAN, ..loading() }));
    assert!(bad(Loading { cargo_at: [0.5, 0.0], ..loading() }));
    assert!(bad(Loading { battery_at: [f64::NAN, 0.0], ..loading() }));
    // Allowed, but the report warns.
    let far = Loading { cargo_kg: 2.5, cargo_at: [0.14, 0.14], ..loading() };
    assert_eq!(Drone::new(&far).unwrap().report(1.225).problems.len(), 1);
    assert!(Drone::new(&loading()).unwrap().report(1.225).problems.is_empty());
}
