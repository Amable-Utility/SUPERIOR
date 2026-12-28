//! Fly Calisto, the example rocket of the RocketPy project, from its published inputs only.
//! Nothing here comes from RocketPy's results. `cargo run --release --example calisto`
//! With `-- shape` the published drag file is left aside and drag comes from the shape alone, for fins 3 mm thick
//! (not published, our guess) or the thickness given in mm: `-- shape 5`.

use std::f64::consts::PI;
use superior_core::drag;
use superior_core::environment::Environment;
use superior_core::math::interp;
use superior_core::propulsion::{Engine, Kind};
use superior_core::rocket::{Deploy, Edge, Fins, Load, Lump, Parachute, Rocket, Shoulder, Stage};
use superior_core::world::{Command, LaunchPad, World};

const RADIUS: f64 = 0.0635;
/// Their positions count from the balance point without motor, towards the nose. Ours from the nose tip, towards the tail.
const NOSE_TIP: f64 = 1.278;
const NOZZLE: f64 = NOSE_TIP + 1.255;

/// A thin tube with this mass, balance point and moments of inertia.
fn tube(mass: f64, station: f64, transverse: f64, axial: f64) -> Lump {
    let length = (12.0 * (transverse - axial / 2.0) / mass).sqrt();
    Lump { mass, station, length, radius: (axial / mass).sqrt(), hollow: true }
}

fn calisto(fin_thickness_m: f64) -> Rocket {
    let file = |name: &str| {
        let path = format!("{}/tests/data/calisto/{name}", env!("CARGO_MANIFEST_DIR"));
        std::fs::read_to_string(path).unwrap()
    };
    let drag: Vec<(f64, f64)> = file("drag.csv")
        .lines()
        .filter_map(|l| l.split_once(','))
        .map(|(m, c)| (m.trim().parse().unwrap(), c.trim().parse().unwrap()))
        .collect();
    let mut curve = vec![(0.0, 0.0)];
    curve.extend(file("Cesaroni_M1670.eng").lines().skip(1).filter_map(|l| {
        let mut n = l.split_whitespace().map(|x| x.parse::<f64>().unwrap());
        Some((n.next()?, n.next()?))
    }));
    let mut impulse = vec![0.0];
    for w in curve.windows(2) {
        impulse.push(impulse[impulse.len() - 1] + (w[1].0 - w[0].0) * (w[0].1 + w[1].1) / 2.0);
    }
    let (outer, inner, grain, count, gap) = (0.033_f64, 0.015_f64, 0.120, 5.0, 0.005);
    let propellant = count * grain * PI * (outer * outer - inner * inner) * 1815.0;
    let grains = Lump {
        mass: propellant,
        // Middle of the grains 0.397 m above the nozzle: an input the given list left out.
        station: NOZZLE - 0.397,
        length: count * grain + (count - 1.0) * gap,
        radius: outer.hypot(inner),
        hollow: false,
    };
    let (root, tip) = (0.120, 0.040);
    let fins = Fins {
        count: 4,
        root,
        tip,
        span: 0.100,
        // Not given: a straight trailing edge, which is what RocketPy takes without one.
        sweep: root - tip,
        leading_edge: NOSE_TIP + 1.04956,
        body_radius: RADIUS,
        thickness: fin_thickness_m,
        planar: false,
        cant_deg: 0.0,
        tube: false,
        set_drag_m2: None,
        edge: Edge::Rounded,
        // The material is not given, so there is no flutter speed.
        shear_pa: None,
        rough_m: None,
    };
    let (nose, boat, boat_long, end) = (0.55829, NOSE_TIP + 1.194656, 0.060, 0.0435);
    // Von Karman nose.
    let mut outline: Vec<(f64, f64)> = (0..=32)
        .map(|i| {
            let x = f64::from(i) / 32.0;
            let t = (1.0 - 2.0 * x).acos();
            (x * nose, RADIUS * ((t - (2.0 * t).sin() / 2.0) / PI).max(0.0).sqrt())
        })
        .collect();
    outline.extend([(boat, RADIUS), (boat + boat_long, end)]);
    let chute = |drag_area: f64, deploy| Parachute {
        diameter: (4.0 * drag_area / PI).sqrt(),
        count: 1,
        cd: 1.0,
        deploy,
        replaces: false,
    };
    Rocket {
        rollers: vec![],
        length: NOZZLE,
        radius: RADIUS,
        area: PI * RADIUS * RADIUS,
        shoulders: vec![
            Shoulder { stage: 0, station: nose / 2.0, change: RADIUS * RADIUS },
            Shoulder {
                stage: 0,
                station: boat + boat_long / 3.0 * (1.0 + end / (RADIUS + end)),
                change: end * end - RADIUS * RADIUS,
            },
        ],
        outline,
        escape_tower: None,
        capsule: false,
        drag,
        shape_drag: vec![],
        set_drag: vec![],
        rough: vec![],
        set_lift: [vec![], vec![]],
        stages: vec![Stage {
            engine: Engine {
                id: "cesaroni_m1670".into(),
                propellant_kg: propellant,
                kind: Kind::Solid { curve, impulse },
                ..Engine::none()
            },
            dry: vec![tube(14.426, NOSE_TIP, 6.321, 0.034), tube(1.815, NOZZLE - 0.317, 0.125, 0.002)],
            loads: vec![Load { full: grains, settles: false }],
            fins: vec![fins],
            front: 0.0,
            back: NOZZLE,
            radius: RADIUS,
        }],
        parachutes: vec![
            chute(1.0, Deploy::Apogee),
            chute(10.0, Deploy::DescentBelowAgl { altitude_m: 800.0 }),
        ],
        parachute_station: nose,
        volume: None,
        lift: 1.0,
        engine_lean: [0.0; 2],
        sections: vec![],
        sides: vec![],
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let shape = args.first().is_some_and(|a| a == "shape");
    let thickness_mm: f64 = args.get(1).map_or(3.0, |x| x.parse().unwrap());
    let mut rocket = calisto(thickness_mm / 1000.0);
    if shape {
        let ours = drag::table(&rocket, 0..1);
        println!("drag from shape, fins {thickness_mm} mm thick\n Mach    ours    file");
        for m in [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0, 1.1, 1.3, 1.5, 2.0] {
            let (a, b) = (interp(&ours, m), interp(&rocket.drag, m));
            println!("{m:5.1} {a:7.3} {b:7.3}  {:+.0}%", (a / b - 1.0) * 100.0);
        }
        rocket.drag = ours;
    }
    let r = &rocket.report().firing_order[0];
    println!(
        "mass at liftoff {:.3} kg, at burnout {:.3} kg, propellant {:.3} kg",
        r.ignition_mass_kg, r.burnout_mass_kg, r.propellant_kg
    );
    println!(
        "balance point {:.3} m, centre of pressure {:.3} m from the nose tip",
        r.cg_from_nose_m, r.cp_from_nose_m
    );
    println!(
        "static margin {:.2} at liftoff, {:.2} body widths at burnout",
        r.static_margin_cal, r.static_margin_cal_burnout
    );
    let pad = LaunchPad {
        latitude_deg: 32.990254,
        longitude_deg: -106.974998,
        rail_length_m: 5.2,
        elevation_deg: 85.0,
        azimuth_deg: 0.0,
    };
    // RocketPy's guide takes the weather forecast of the day, which cannot be repeated: standard air, no wind.
    let env = Environment::earth("calm", 1400.0).unwrap();
    let mut w = World::new(rocket, env, pad);
    w.sync_in(&[Command::Ignite]);
    println!("time s  height m  speed m/s   Mach  drag N  thrust N  margin");
    let (mut next, mut mach) = (0.0, 0.0_f64);
    while !w.finished() && w.time() < 2000.0 {
        w.step();
        if w.time() >= next {
            let s = w.sync_out();
            for e in &s.events {
                println!("  {:.2} s {:?}", e.time_s, e.kind);
            }
            if let Some(t) = s.bodies[0].telemetry {
                mach = mach.max(t.mach);
                println!(
                    "{:6.1} {:9.1} {:10.2} {:6.3} {:7.1} {:9.1} {:7.2}",
                    s.time_s, t.height_m, t.speed_m_s, t.mach, t.drag_n, t.thrust_n, t.static_margin_cal
                );
            }
            next += if w.time() < 30.0 { 1.0 } else { 20.0 };
        }
    }
    for e in &w.sync_out().events {
        println!("  {:.2} s {:?}", e.time_s, e.kind);
    }
    println!("{:#?}", w.summary());
}
