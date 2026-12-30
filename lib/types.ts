import type { CardStatus } from './theme';

export type Subscores = { centering: number; corners: number; edges: number; surface: number };

export type GradeResult = {
  grade: number;
  grade_low: number;
  grade_high: number;
  model_grade: number;
  sonnet_grade: number | null;
  subscores: Subscores | null;
  used_back: boolean;
  sonnet_used: boolean;
  note: string | null;
  message: string;
  scan_id?: string | null;   // set when the grade was saved to a card in the collection
};

// A card in the user's collection
export type Card = {
  id: string;
  catalog: string;
  catalog_id: string | null;
  name: string;
  set_id: string | null;
  set_name: string | null;
  number: string | null;
  variant: string | null;
  image_url: string | null;        // official catalog image
  status: CardStatus;
  sent_to_psa_at: string | null;
  notes: string | null;
  created_at: string;
  front_photo_url: string | null;  // the user's own photos (links expire after an hour)
  back_photo_url: string | null;
  latest_grade?: number | null;
  latest_grade_low?: number | null;
  latest_grade_high?: number | null;
  psa_grade?: number | null;       // the real PSA grade, if the user reported it (collection list only)
};

export type Scan = {
  id: string;
  created_at: string;
  final_grade: number;
  grade_low: number | null;
  grade_high: number | null;
  model_grade: number | null;
  sonnet_grade: number | null;
  subscores: Subscores | null;
  front_photo_url: string | null;
  back_photo_url: string | null;
};

export type PsaReport = {
  cert_number: string;
  psa_grade: number;
  verified: boolean;
  label_photo_url: string | null;
  created_at: string;
};

export type CardDetail = Card & {
  scans: Scan[];
  psa_reports: PsaReport[];
  market_prices_usd?: Record<string, number> | null;
};

// A catalog card suggested by /identify
export type Match = {
  catalog_id: string;
  name: string;
  set_id: string | null;
  set_name: string | null;
  number: string | null;
  set_total: string | null;
  rarity: string | null;
  variants: string[];
  image_url: string | null;
  market_prices_usd: Record<string, number>;
  match_score: number;
};

export type IdentifyResult = {
  printed: { name: string | null; number: string | null; set_total: string | null; year: string | null };
  matches: Match[];
  message: string;
};

export type SearchResult = { catalog_id: string; name: string; number: string | null; set_name: string | null; image_url: string | null };

export type Me = {
  id: string;
  consent_training: boolean;
  birth_year_ok: boolean;
  created_at: string;
  card_count: number;
};

/** PSA slab prices from current eBay listings (GET /collection/{id}/psa-prices) */
export type PsaPrice = { grade: number; median: number; low: number; high: number; count: number };
export type PsaPrices = {
  grades: PsaPrice[];          // highest grade first; grades with too few listings are left out
  listings_checked: number;
  source: string;
  search_url: string;
  updated_at: string;
};
