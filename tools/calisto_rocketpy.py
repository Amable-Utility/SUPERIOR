"""Fly Calisto in RocketPy itself (pip install rocketpy) with the inputs of core/examples/calisto.rs."""
import sys
from pathlib import Path
from rocketpy import Environment, SolidMotor, Rocket, Flight
D=str(Path(__file__).resolve().parents[1]/'assets/benchmarks/calisto')+'/'
env=Environment(latitude=32.990254,longitude=-106.974998,elevation=1400); env.set_atmospheric_model(type='standard_atmosphere')
m=SolidMotor(thrust_source=D+'Cesaroni_M1670.eng',dry_mass=1.815,dry_inertia=(0.125,0.125,0.002),nozzle_radius=0.033,grain_number=5,grain_density=1815,grain_outer_radius=0.033,grain_initial_inner_radius=0.015,grain_initial_height=0.12,grain_separation=0.005,grains_center_of_mass_position=0.397,center_of_dry_mass_position=0.317,nozzle_position=0,burn_time=3.9,throat_radius=0.011,coordinate_system_orientation='nozzle_to_combustion_chamber')
r=Rocket(radius=0.0635,mass=14.426,inertia=(6.321,6.321,0.034),power_off_drag=D+'drag.csv',power_on_drag=D+'drag.csv',center_of_mass_without_motor=0,coordinate_system_orientation='tail_to_nose')
r.add_motor(m,position=-1.255)
r.add_nose(length=0.55829,kind='von karman',position=1.278)
r.add_trapezoidal_fins(n=4,root_chord=0.12,tip_chord=0.04,span=0.1,position=-1.04956,cant_angle=0)
r.add_tail(top_radius=0.0635,bottom_radius=0.0435,length=0.06,position=-1.194656)
if '--buttons' in sys.argv: r.set_rail_buttons(upper_button_position=0.0818,lower_button_position=-0.618,angular_position=45)
r.add_parachute('drogue',cd_s=1.0,trigger='apogee',sampling_rate=105,lag=0,noise=(0,0,0))
r.add_parachute('main',cd_s=10.0,trigger=800,sampling_rate=105,lag=0,noise=(0,0,0))
f=Flight(rocket=r,environment=env,rail_length=5.2,inclination=85,heading=0)
t_end=f.t_final
print('RUN',sys.argv[1:])
print('mass',r.total_mass(0),'burnout',r.total_mass(3.9)); print('margin',r.static_margin(0),r.static_margin(3.9)); print('cg nose',1.278-r.center_of_mass(0),'cp nose',1.278-r.cp_position(0),'cp M.8',1.278-r.cp_position(0.8))
print('rail exit',f.out_of_rail_time,f.out_of_rail_velocity,'effective rail',f.effective_1rl,f.effective_2rl)
print('apogee',f.apogee-1400,f.apogee_time); print('max speed',f.max_speed,f.max_speed_time,'mach',f.max_mach_number,'q',f.max_dynamic_pressure,'acc',f.max_acceleration)
print('impact',f.impact_velocity,t_end); print('chutes',[(a,p.name) for a,p in f.parachute_events])
for t in [1,2,3,4,5,8,10,15,20,25]: print(t,round(f.z(t)-1400,1),round(f.speed(t),2),round(f.mach_number(t),3))
