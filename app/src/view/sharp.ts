// Every texture is filtered four times along the way it leans away from the camera, so that the ground and the pad stay
// sharp at low angles. Three.js takes less where a graphics card cannot do four. Imported before anything makes a texture.
import { Texture } from 'three';
Texture.DEFAULT_ANISOTROPY = 4;
