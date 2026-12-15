
export type AssistantLang = 'en' | 'el';

export interface AssistantCopy {
  locale: string;
  title: string;
  loading: string;
  go: string;
  working: string;
  missingKey: string;
  originRefused: string;
  invalidKey: string;
  unavailable: string;
  unreachable: string;
  toolUnavailable: string;
  runFailed: string;
  askAbout: string;
  ask: string;
  thinking: string;
  askPlaceholder: string;
  poweredBy: string;
  nothingBack: string;
  tools: Record<string, string>;
  fields: Record<string, string>;
  options: Record<string, Record<string, string>>;
  heatPump: {
    designLoad: (kw: string, flowC: string) => string;
    spaceHeating: string;
    hotWater: string;
    specificLoad: string;
    emitterNotes: Record<string, string> | null;
    estimateNote: string;
  };
  heatingCost: {
    cheapest: (label: string) => string;
    annual: string;
    methods: Record<string, string> | null;
    note: string;
  };
  interiorCost: {
    from: (price: string) => string;
    weeks: (min: string, max: string) => string;
    discount: (pct: string) => string;
    individually: string;
    houseNote: string;
    note: string;
  };
  kitchen: {
    estimated: string;
    note: string | null;
    range: (perMetreLow: string, perMetreHigh: string, vatIncluded: boolean) => string;
  };
}

const EN: AssistantCopy = {
  locale: 'en-IE',
  title: 'What can we help you find?',
  loading: 'Loading…',
  go: 'Go',
  working: 'Working…',
  missingKey: 'This assistant is missing its embed key.',
  originRefused: 'This website is not allowed to use this embed key.',
  invalidKey: 'This embed key is not valid.',
  unavailable: 'The assistant is not available right now.',
  unreachable: 'Could not reach the assistant.',
  toolUnavailable: 'This calculator is not available right now.',
  runFailed: 'That did not work. Please try again.',
  askAbout: 'Ask about this',
  ask: 'Ask',
  thinking: 'Thinking…',
  askPlaceholder: 'e.g. would this suit a small bathroom?',
  poweredBy: 'Powered by ',
  nothingBack: 'Nothing came back for that.',
  tools: {},
  fields: {
    climate_zone: 'Climate Zone',
    property_type: 'Property Type',
    project_area_m2: 'Area (m²)',
    design_package: 'Package',
    run_length_m: 'Running metres of cabinets, every wall and the island',
  },
  options: {
    insulation_level: {
      none: 'No insulation (pre-1980)',
      medium: 'Partial / post-1980',
      modern: 'Well insulated (KENAK)',
      passive: 'Passive house / nZEB',
    },
    emitter: {
      underfloor: 'Underfloor heating (35 °C)',
      fan_coil: 'Fan Coils (45 °C)',
      low_temp_radiator: 'Low-Temperature Radiators (50 °C)',
      high_temp_radiator: 'Existing Radiators (60 °C)',
    },
    climate_zone: {
      A: 'A — South / islands (warmest)',
      B: 'B — Athens / central coast',
      C: 'C — Northern Greece',
      D: 'D — Mountainous (coldest)',
    },
    property_type: {
      apartment: 'Apartment',
      commercial: 'Restaurant, hotel or office',
      house: 'House or villa',
    },
    design_package: {
      basic: 'Basic: layouts and visualizations',
      full: 'Full: plus drawings and specification',
      supervised: 'Supervised: plus supervision of your contractor',
    },
  },
  heatPump: {
    designLoad: (kw, flowC) => `Design load ${kw} kW · flow temperature ${flowC}°C`,
    spaceHeating: 'Space heating',
    hotWater: 'Hot water',
    specificLoad: 'Specific load',
    emitterNotes: null,
    estimateNote: 'A first estimate. It does not replace a heat-loss study.',
  },
  heatingCost: {
    cheapest: (label) => `${label} is cheapest per year`,
    annual: 'Annual running cost',
    methods: null,
    note: 'Running cost only. Equipment and installation are not included.',
  },
  interiorCost: {
    from: (price) => `from ${price}`,
    weeks: (min, max) => `${min}–${max} weeks of design`,
    discount: (pct) => `Includes ${pct}% off for the area`,
    individually: 'Priced individually',
    houseNote: 'Every house or villa is different, so it gets its own quote instead of a rate per m².',
    note: 'A rough guide to the design fee. Construction and furniture are not included. The final price depends on the scope of work.',
  },
  kitchen: {
    estimated: 'Estimated total',
    note: null,
    range: (lo, hi, vat) => `Indicative, ${lo}–${hi} per running metre${vat ? ' including VAT' : ' excluding VAT'}, depending on doors, carcass, worktop and mechanisms. The final price is a written quote.`,
  },
};

const EL: AssistantCopy = {
  locale: 'el-GR',
  title: 'Πώς μπορούμε να βοηθήσουμε;',
  loading: 'Φόρτωση…',
  go: 'Υπολογισμός',
  working: 'Υπολογίζουμε…',
  missingKey: 'Λείπει το κλειδί ενσωμάτωσης του εργαλείου.',
  originRefused: 'Αυτή η ιστοσελίδα δεν επιτρέπεται να χρησιμοποιεί το κλειδί.',
  invalidKey: 'Το κλειδί ενσωμάτωσης δεν είναι έγκυρο.',
  unavailable: 'Το εργαλείο δεν είναι διαθέσιμο αυτή τη στιγμή.',
  unreachable: 'Δεν ήταν δυνατή η σύνδεση με το εργαλείο.',
  toolUnavailable: 'Ο υπολογιστής δεν είναι διαθέσιμος αυτή τη στιγμή.',
  runFailed: 'Κάτι δεν πήγε καλά. Δοκιμάστε ξανά.',
  askAbout: 'Ρωτήστε για το αποτέλεσμα',
  ask: 'Ερώτηση',
  thinking: 'Σκεφτόμαστε…',
  askPlaceholder: 'π.χ. αρκεί για σπίτι με ενδοδαπέδια;',
  poweredBy: 'Με την τεχνολογία του ',
  nothingBack: 'Δεν υπάρχει αποτέλεσμα για αυτά τα στοιχεία.',
  tools: {
    calculate_heat_pump_sizing: 'Ισχύς αντλίας θερμότητας',
    calculate_heating_cost_comparison: 'Σύγκριση κόστους θέρμανσης',
    calculate_interior_design_cost: 'Κόστος μελέτης διακόσμησης',
    calculate_kitchen_cost: 'Εκτίμηση κόστους κουζίνας',
    price_my_spec: 'Πόσο κοστίζει αυτό',
    material_search: 'Τι ταιριάζει με αυτό',
  },
  fields: {
    floor_area_m2: 'Θερμαινόμενη επιφάνεια (m²)',
    insulation_level: 'Μόνωση κτιρίου',
    emitter: 'Σύστημα απόδοσης θερμότητας',
    climate_zone: 'Κλιματική ζώνη',
    specific_energy_kwh_m2_yr: 'Ενεργειακή κατανάλωση κτιρίου (kWh/m² ανά έτος, από το ΠΕΑ)',
    property_type: 'Είδος χώρου',
    project_area_m2: 'Επιφάνεια (m²)',
    design_package: 'Πακέτο μελέτης',
    run_length_m: 'Τρέχοντα μέτρα ντουλαπιών, όλοι οι τοίχοι και η νησίδα',
  },
  options: {
    insulation_level: {
      none: 'Χωρίς μόνωση (πριν το 1980)',
      medium: 'Μερική μόνωση (μετά το 1980)',
      modern: 'Καλή μόνωση (ΚΕΝΑΚ)',
      passive: 'Παθητικό κτίριο / nZEB',
    },
    emitter: {
      underfloor: 'Ενδοδαπέδια θέρμανση (35 °C)',
      fan_coil: 'Fan Coil (45 °C)',
      low_temp_radiator: 'Σώματα χαμηλής θερμοκρασίας (50 °C)',
      high_temp_radiator: 'Υπάρχοντα σώματα καλοριφέρ (60 °C)',
    },
    climate_zone: {
      A: 'Α — Νότια Ελλάδα και νησιά (η θερμότερη)',
      B: 'Β — Αθήνα και κεντρικά παράλια',
      C: 'Γ — Βόρεια Ελλάδα',
      D: 'Δ — Ορεινές περιοχές (η ψυχρότερη)',
    },
    property_type: {
      apartment: 'Διαμέρισμα',
      commercial: 'Εστιατόριο, ξενοδοχείο ή γραφείο',
      house: 'Μονοκατοικία ή βίλα',
    },
    design_package: {
      basic: 'Βασικό: κατόψεις και φωτορεαλιστικά',
      full: 'Πλήρες: με σχέδια και προδιαγραφές υλικών',
      supervised: 'Με επίβλεψη: πλήρες και επίβλεψη των εργασιών',
    },
  },
  heatPump: {
    designLoad: (kw, flowC) => `Φορτίο σχεδιασμού ${kw} kW · θερμοκρασία προσαγωγής ${flowC}°C`,
    spaceHeating: 'Θέρμανση χώρων',
    hotWater: 'Ζεστό νερό χρήσης',
    specificLoad: 'Ειδικό φορτίο',
    emitterNotes: {
      underfloor: 'Η ενδοδαπέδια λειτουργεί στους ~35 °C, τη χαμηλότερη θερμοκρασία προσαγωγής, άρα η αντλία πετυχαίνει τον καλύτερο COP. Ιδανικός συνδυασμός.',
      fan_coil: 'Τα fan coil λειτουργούν στους ~45 °C. Καλός COP και γρήγορη απόκριση· ταιριάζουν με τις περισσότερες αντλίες αέρα-νερού.',
      low_temp_radiator: 'Τα σώματα χαμηλής θερμοκρασίας θέλουν ~50 °C. Αποδεκτός COP, εφόσον τα σώματα έχουν υπολογιστεί για χαμηλή θερμοκρασία.',
      high_temp_radiator: 'Τα υπάρχοντα σώματα υψηλής θερμοκρασίας θέλουν ~60 °C, κάτι που ρίχνει τον COP. Εξετάστε αντλία υψηλών θερμοκρασιών ή μεγαλύτερα σώματα.',
    },
    estimateNote: 'Πρώτη εκτίμηση. Δεν αντικαθιστά τη μελέτη θερμικών απωλειών.',
  },
  heatingCost: {
    cheapest: (label) => `Φθηνότερη επιλογή ανά έτος: ${label}`,
    annual: 'Ετήσιο κόστος λειτουργίας',
    methods: {
      oil: 'Πετρέλαιο θέρμανσης',
      gas: 'Φυσικό αέριο',
      ac: 'Κλιματιστικό',
      heat_pump: 'Αντλία θερμότητας',
      energy_fireplace: 'Ενεργειακό τζάκι',
      non_energy_fireplace: 'Ανοιχτό τζάκι',
    },
    note: 'Μόνο κόστος λειτουργίας. Δεν περιλαμβάνει εξοπλισμό και εγκατάσταση.',
  },
  interiorCost: {
    from: (price) => `από ${price}`,
    weeks: (min, max) => `${min}–${max} εβδομάδες μελέτης`,
    discount: (pct) => `Περιλαμβάνει έκπτωση ${pct}% λόγω επιφάνειας`,
    individually: 'Κατόπιν προσφοράς',
    houseNote: 'Κάθε μονοκατοικία ή βίλα είναι διαφορετική, γι’ αυτό κοστολογείται με ξεχωριστή προσφορά και όχι ανά m².',
    note: 'Ενδεικτική αμοιβή μελέτης. Δεν περιλαμβάνει κατασκευή και έπιπλα. Η τελική τιμή εξαρτάται από το εύρος των εργασιών.',
  },
  kitchen: {
    estimated: 'Εκτιμώμενο σύνολο',
    note: 'Εκτίμηση χωρίς ΦΠΑ για εντοιχισμένη κουζίνα εσωτερικού χώρου. Δεν περιλαμβάνει συσκευές, νεροχύτη, μπαταρία και μεταφορά.',
    range: (lo, hi, vat) => `Ενδεικτικά ${lo}–${hi} ανά τρέχον μέτρο ${vat ? 'με ΦΠΑ' : 'χωρίς ΦΠΑ'}, ανάλογα με την πόρτα, το σώμα, τον πάγκο και τους μηχανισμούς. Η τελική τιμή δίνεται με γραπτή προσφορά.`,
  },
};

export const ASSISTANT_COPY: Record<AssistantLang, AssistantCopy> = { en: EN, el: EL };

export const SHOWN_OPTIONAL_FIELDS: Record<string, Record<string, string>> = {
  calculate_heat_pump_sizing: { climate_zone: 'C' },
};

export function resolveAssistantLang(el: Element): AssistantLang {
  const own = el.getAttribute('lang') ?? el.closest('[lang]')?.getAttribute('lang') ?? '';
  return own.toLowerCase().startsWith('el') ? 'el' : 'en';
}
