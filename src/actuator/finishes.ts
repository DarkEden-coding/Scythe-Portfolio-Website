import { Color } from 'three';
import type { SurfaceFinish } from './cadMaterial.ts';

// Finishes and metal colours (linear) as in the Blender renders (blender/materials.py), shared by
// the actuator and the machine viewer.

export const PLA: SurfaceFinish = { roughness: 0.48, metalness: 0 };
export const PLASTIC: SurfaceFinish = { roughness: 0.45, metalness: 0 };
export const STEEL: SurfaceFinish = { roughness: 0.12, metalness: 1 };
export const STEEL_COLOUR = new Color(0.62, 0.63, 0.65);
export const BRASS: SurfaceFinish = { roughness: 0.28, metalness: 1 };
export const BRASS_COLOUR = new Color(0.72, 0.5, 0.2);
export const STAINLESS: SurfaceFinish = { roughness: 0.22, metalness: 1 };
export const STAINLESS_COLOUR = new Color(0.56, 0.57, 0.58);
export const INSERT_BRASS: SurfaceFinish = { roughness: 0.34, metalness: 1 };
export const INSERT_COLOUR = new Color(0.78, 0.56, 0.24);
/** Dyed anodised aluminium under a thin clear coat. */
export const ANODISED: SurfaceFinish = { roughness: 0.3, metalness: 1, clearcoat: 0.25, clearcoatRoughness: 0.1 };
/** Epoxy-coated stator core. */
export const COATED: SurfaceFinish = { roughness: 0.5, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.25 };
