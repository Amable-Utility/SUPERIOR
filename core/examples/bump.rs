//! Fly the drone into things: how fast, and what breaks. `cargo run --release --example bump`
use superior_core::breakup::Solid;
use superior_core::drone::{Drone, Flight, Loading, Mode, Order, Phase, Sticks};
use superior_core::environment::Environment;

fn main() {
    let l = Loading { battery: "long".into(), battery_at: [0.0, 0.01], cargo_kg: 0.3, cargo_at: [0.0, 0.0] };
    let still = Sticks { throttle: 0.0, yaw: 0.0, pitch: 0.0, roll: 0.0 };
    let drone = Drone::new(&l).unwrap();
    let rep = drone.report(1.225);
    println!("{:.2} kg, most thrust {:.1} N", drone.mass(), rep.most_thrust_n);
    for j in &rep.joints {
        println!("{:18} x{} {:?} end push {:.0} N", j.name, j.count, j.holds, j.push_n);
    }
    let up = |solids: Vec<Solid>, height: f64| {
        let mut f =
            Flight::new(Drone::new(&l).unwrap(), Environment::earth("calm", 3.0).unwrap(), 28.6, -80.6);
        f.surround(solids);
        f.order(Order::TakeOff);
        f.run(6.0, still, Mode::Steady);
        while f.look().height_m < height {
            f.run(0.05, Sticks { throttle: 0.6, ..still }, Mode::Steady);
        }
        f.run(4.0, still, Mode::Steady);
        f
    };
    let show = |what: String, f: &mut Flight| {
        let mut events = vec![];
        let (mut last, mut speed) = (f.look(), 0.0);
        for _ in 0..200 {
            f.run(0.05, still, Mode::Steady);
            let l = f.look();
            events.extend(l.events.clone());
            if l.joints.is_none() {
                speed = l.velocity.norm();
            }
            last = l;
        }
        println!(
            "{what}: {:?} {events:?} last whole at {speed:.1} m/s, height {:.2}",
            last.phase, last.height_m
        );
        for j in last.joints.iter().flatten().filter(|j| j.broke) {
            println!("    {} {:?} {:.3} of {:.3}", j.name, j.how, j.load, j.limit);
        }
        if let Some(p) = &last.pieces {
            let v: Vec<_> = p
                .iter()
                .map(|p| format!("{:.1},{:.1},{:.1}", p.position.x, p.position.y, p.position.z))
                .collect();
            println!("    {v:?}");
        }
    };
    for h in [1.0, 2.0, 4.0, 10.0, 40.0] {
        let mut f = up(vec![], h);
        // Fans off in the air: an empty battery.
        f.set_charge(0.0);
        show(format!("fall from {h} m"), &mut f);
    }
    for v in [0.15, 0.3, 0.6, 1.0] {
        let tree = Solid::Round { x: 0.0, z: -20.0, low: 0.0, high: 8.0, low_radius: 0.2, high_radius: 0.2 };
        let mut f = up(vec![tree], 3.0);
        while f.look().position.z > -19.4 && f.phase() == Phase::Flying {
            f.run(0.02, Sticks { pitch: v, ..still }, Mode::Steady);
        }
        show(format!("into a trunk, stick {v}, {:.1} m/s", f.look().velocity.norm()), &mut f);
    }
}
