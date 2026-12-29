import { BACKGROUND_LAYER_SETTINGS } from "./layers/background_layer_settings";
import { CAMERA_LAYER_SETTINGS } from "./layers/camera_layer_settings";
import { VIDEO_LAYER_SETTINGS } from "./layers/video_layer_settings";
import { COMPRESSOR_SETTINGS } from "./modulators/compressor_settings";
import { LFO_SETTINGS } from "./modulators/lfo_settings";
import { RANDOM_SETTINGS } from "./modulators/random_settings";
import { RING_SETTINGS } from "./modulators/ring_settings";
import { ADJUSTMENT_SHADER_SETTINGS } from "./shaders/adjustment_shader_settings";
import { ANTIALIAS_SHADER_SETTINGS } from "./shaders/antialias_shader_settings";
import { BICHROMATIC_SPLIT_SHADER_SETTINGS } from "./shaders/bichromatic_split_shader_settings";
import { ANAGLYPH_SHADER_SETTINGS } from "./shaders/anaglyph_shader_settings";
import { BAYER_DITHERING_SHADER_SETTINGS } from "./shaders/bayer_dithering_shader_settings";
import { BRIGHTNESS_POSTERIZE_SHADER_SETTINGS } from "./shaders/brightness_posterize_shader_settings";
import { BLUR_SHADER_SETTINGS } from "./shaders/blur_shader_settings";
import { BNW_SHADER_SETTINGS } from "./shaders/bnw_shader_settings";
import { CHROMA_SHADER_SETTINGS } from "./shaders/chroma_shader_settings";
import { CROSSES_SHADER_SETTINGS } from "./shaders/crosses_shader_settings";
import { DATAMOSH_SHADER_SETTINGS } from "./shaders/datamosh_shader_settings";
import { DRIP_SHADER_SETTINGS } from "./shaders/drip_shader_settings";
import { DROP_SHADOW_SHADER_SETTINGS } from "./shaders/drop_shadow_shader_settings";
import { EDGES_SHADER_SETTINGS } from "./shaders/edges_shader_settings";
import { ENGRAVING_SHADER_SETTINGS } from "./shaders/engraving_shader_settings";
import { FEEDBACK_SHADER_SETTINGS } from "./shaders/feedback_shader_settings";
import { HALFTONE_SHADER_SETTINGS } from "./shaders/halftone_shader_settings";
import { HLINES_SHADER_SETTINGS } from "./shaders/hlines_shader_settings";
import { HNOISE_SHADER_SETTINGS } from "./shaders/hnoise_shader_settings";
import { HSB_BLUR_SHADER_SETTINGS } from "./shaders/hsb_blur_shader_settings";
import { HUE_OFFSET_SHADER_SETTINGS } from "./shaders/hue_offset_shader_settings";
import { HUE_POSTERIZE_SHADER_SETTINGS } from "./shaders/hue_posterize_shader_settings";
import { KALEIDOSCOPE_SHADER_SETTINGS } from "./shaders/kaleidoscope_shader_settings";
import { LIGHT_SPLIT_SHADER_SETTINGS } from "./shaders/light_split_shader_settings";
import { LUMA_KEY_SHADER_SETTINGS } from "./shaders/luma_key_shader_settings";
import { MASK_FROM_SHADER_SETTINGS } from "./shaders/mask_from_shader_settings.ts";
import { MASK_TO_SHADER_SETTINGS } from "./shaders/mask_to_shader_settings";
import { MOIRE_SHADER_SETTINGS } from "./shaders/moire_shader_settings";
import { MONTECARLO_SHADER_SETTINGS } from "./shaders/montecarlo_shader_settings";
import { MOVEMENT_EXTRACTION_SHADER_SETTINGS } from "./shaders/movement_extraction_shader_settings";
import { NEGATIVE_SHADER_SETTINGS } from "./shaders/negative_shader_settings";
import { ONION_SKIN_SHADER_SETTINGS } from "./shaders/onion_skin_shader_settings";
import { OUTER_GLOW_SHADER_SETTINGS } from "./shaders/outer_glow_shader_settings";
import { OUTER_STROKE_SHADER_SETTINGS } from "./shaders/outer_stroke_shader_settings";
import { PALETTE_RECOLOUR_SHADER_SETTINGS } from "./shaders/palette_recolour_shader_settings";
import { PIXELATE_SHADER_SETTINGS } from "./shaders/pixelate_shader_settings";
import { POSTERIZE_SHADER_SETTINGS } from "./shaders/posterize_shader_settings";
import { PRIMARY_DITHERING_SHADER_SETTINGS } from "./shaders/primary_dithering_shader_settings";
import { RAINBOW_HALO_SHADER_SETTINGS } from "./shaders/rainbow_halo_shader_settings";
import { RECOLOUR_SHADER_SETTINGS } from "./shaders/recolour_shader_settings";
import { DUAL_RECOLOUR_SHADER_SETTINGS } from "./shaders/dual_recolour_shader_settings";
import { RGBLEND_SHADER_SETTINGS } from "./shaders/rgblend_shader_settings";
import { SCRAMBLE_SHADER_SETTINGS } from "./shaders/scramble_shader_settings";
import { STROBE_SHADER_SETTINGS } from "./shaders/strobe_shader_settings";
import { VHS_SHADER_SETTINGS } from "./shaders/vhs_shader_settings";
import { VLINES_SHADER_SETTINGS } from "./shaders/vlines_shader_settings";
import { TIME_SLICE_SHADER_SETTINGS } from "./shaders/time_slice_shader_settings";
import { XEROX_SHADER_SETTINGS } from "./shaders/xerox_shader_settings";

export interface ISetting {
  field: string;
  type: string;
  values?: string[];
  /** The lowest value of an integer, if it isn't 0. */
  min?: number;
  onchange: (
    id: number,
    value: string | boolean | number,
    owner: string,
  ) => void;
  /** For a layer: what choosing none is called. */
  noLayer?: string;
  signalizable: boolean;
}

export const LAYER_SETTINGS: { [key: string]: ISetting[] } = {
  background: BACKGROUND_LAYER_SETTINGS,
  video: VIDEO_LAYER_SETTINGS,
  camera: CAMERA_LAYER_SETTINGS,
};

export const SHADER_SETTINGS: { [key: string]: ISetting[] } = {
  adjustment: ADJUSTMENT_SHADER_SETTINGS,
  bichromatic_split: BICHROMATIC_SPLIT_SHADER_SETTINGS,
  bayer_dithering: BAYER_DITHERING_SHADER_SETTINGS,
  pixelate: PIXELATE_SHADER_SETTINGS,
  blur: BLUR_SHADER_SETTINGS,
  brightness_posterize: BRIGHTNESS_POSTERIZE_SHADER_SETTINGS,
  bnw: BNW_SHADER_SETTINGS,
  montecarlo: MONTECARLO_SHADER_SETTINGS,
  anaglyph: ANAGLYPH_SHADER_SETTINGS,
  vlines: VLINES_SHADER_SETTINGS,
  halftone: HALFTONE_SHADER_SETTINGS,
  hlines: HLINES_SHADER_SETTINGS,
  hsb_blur: HSB_BLUR_SHADER_SETTINGS,
  hue_offset: HUE_OFFSET_SHADER_SETTINGS,
  hue_posterize: HUE_POSTERIZE_SHADER_SETTINGS,
  chroma: CHROMA_SHADER_SETTINGS,
  luma_key: LUMA_KEY_SHADER_SETTINGS,
  mask_to: MASK_TO_SHADER_SETTINGS,
  mask_from: MASK_FROM_SHADER_SETTINGS,
  scramble: SCRAMBLE_SHADER_SETTINGS,
  negative: NEGATIVE_SHADER_SETTINGS,
  outer_stroke: OUTER_STROKE_SHADER_SETTINGS,
  drop_shadow: DROP_SHADOW_SHADER_SETTINGS,
  outer_glow: OUTER_GLOW_SHADER_SETTINGS,
  crosses: CROSSES_SHADER_SETTINGS,
  rainbow_halo: RAINBOW_HALO_SHADER_SETTINGS,
  moire: MOIRE_SHADER_SETTINGS,
  onion_skin: ONION_SKIN_SHADER_SETTINGS,
  strobe: STROBE_SHADER_SETTINGS,
  vhs: VHS_SHADER_SETTINGS,
  xerox: XEROX_SHADER_SETTINGS,
  antialias: ANTIALIAS_SHADER_SETTINGS,
  movement_extraction: MOVEMENT_EXTRACTION_SHADER_SETTINGS,
  rgblend: RGBLEND_SHADER_SETTINGS,
  kaleidoscope: KALEIDOSCOPE_SHADER_SETTINGS,
  drip: DRIP_SHADER_SETTINGS,
  datamosh: DATAMOSH_SHADER_SETTINGS,
  feedback: FEEDBACK_SHADER_SETTINGS,
  time_slice: TIME_SLICE_SHADER_SETTINGS,
  edges: EDGES_SHADER_SETTINGS,
  engraving: ENGRAVING_SHADER_SETTINGS,
  recolour: RECOLOUR_SHADER_SETTINGS,
  dual_recolour: DUAL_RECOLOUR_SHADER_SETTINGS,
  palette_recolour: PALETTE_RECOLOUR_SHADER_SETTINGS,
  hnoise: HNOISE_SHADER_SETTINGS,
  light_split: LIGHT_SPLIT_SHADER_SETTINGS,
  posterize: POSTERIZE_SHADER_SETTINGS,
  primary_dithering: PRIMARY_DITHERING_SHADER_SETTINGS,
};

export const MODULATOR_SETTINGS: { [key: string]: ISetting[] } = {
  lfo: LFO_SETTINGS,
  random: RANDOM_SETTINGS,
  ring: RING_SETTINGS,
  compressor: COMPRESSOR_SETTINGS,
};
