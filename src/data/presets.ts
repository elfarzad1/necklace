import type { ModelPreset, NecklacePreset } from '../engine/types';

export const NECKLACE_PRESETS: NecklacePreset[] = [
  {
    id: 'diamond-solitaire',
    name: 'تک‌نگین برلیان سولیتر',
    subtitle: 'زنجیر ظریف طلای زرد ۱۸ عیار با تراش برلیان',
    metal: 'طلای ۱۸ عیار · برلیان',
    imageUrl: '/src/assets/images/necklace_diamond_solitaire_1795776946046.jpg',
    defaultScale: 1.0,
    defaultOffsetY: -0.02,
  },
  {
    id: 'emerald-halo',
    name: 'آویز زمرد و هاله الماس',
    subtitle: 'پلاتین سفید با نگین زمرد تراش امرالد و ردیف برلیان',
    metal: 'طلای سفید · زمرد کلمبیا',
    imageUrl: '/src/assets/images/necklace_emerald_halo_1795776947651.jpg',
    defaultScale: 1.02,
    defaultOffsetY: -0.015,
  },
  {
    id: 'gold-medallion',
    name: 'مدالیون خورشید چکش‌کاری',
    subtitle: 'زنجیر فیگارو ۲۲ عیار با سکه برجسته دست‌ساز',
    metal: 'طلای ۲۲ عیار · بافت مات',
    imageUrl: '/src/assets/images/necklace_gold_layered_1795776947966.jpg',
    defaultScale: 0.98,
    defaultOffsetY: -0.02,
  },
];

export const MODEL_PRESETS: ModelPreset[] = [
  {
    id: 'atelier-warm',
    name: 'مدل استودیو · نور گرم چپ',
    lightingNote: 'نور پنجره از سمت چپ',
    imageUrl: '/src/assets/images/model_atelier_warm_1795776944604.jpg',
    initialPose: {
      x: 0.5,
      y: 0.54,
      width: 0.27,
      roll: 0,
      yaw: 0,
      pitch: 0.03,
      distanceCm: 58,
      neckWidthCm: 11.8,
      confidence: 1,
      source: 'calibrated',
    },
  },
  {
    id: 'atelier-dark',
    name: 'مدل استودیو · نور راست',
    lightingNote: 'نور استودیویی از سمت راست',
    imageUrl: '/src/assets/images/model_atelier_dark_1795776946670.jpg',
    initialPose: {
      x: 0.5,
      y: 0.545,
      width: 0.26,
      roll: 0,
      yaw: 0.04,
      pitch: 0.02,
      distanceCm: 60,
      neckWidthCm: 11.4,
      confidence: 1,
      source: 'calibrated',
    },
  },
];
