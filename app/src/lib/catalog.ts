// Photos and categories for the demo services, bundled with the app.
// Photos: Unsplash (Unsplash License). Credits are in the README.
import gelManicure from '../assets/photos/gel-manicure.webp';
import knotlessBraids from '../assets/photos/knotless-braids.webp';
import silkPress from '../assets/photos/silk-press.webp';

export type Category = 'Hair' | 'Nails' | 'Braids';

interface ServiceArt {
  photo: string;
  category: Category;
  blurb: string;
}

const ART: Record<string, ServiceArt> = {
  'Silk press': { photo: silkPress, category: 'Hair', blurb: 'Wash, blow-dry and flat iron for sleek, swinging hair.' },
  'Gel manicure': { photo: gelManicure, category: 'Nails', blurb: 'Shape, cuticle care and a gel colour that lasts.' },
  'Knotless braids': { photo: knotlessBraids, category: 'Braids', blurb: 'Lightweight braids that start flat at the root.' },
};

/** Art for a service, or null for services added later without a photo. */
export const artFor = (serviceName: string | undefined): ServiceArt | null => (serviceName && ART[serviceName]) || null;
