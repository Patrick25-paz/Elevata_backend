/**
 * Business category templates.
 *
 * A template tells the frontend how to adapt the Business Profile, Business
 * Activities and Reports pages to a kind of business: wording, which journals
 * to show, units, expense categories, extra profile fields and report KPIs.
 *
 * Templates are layered (later layers win; objects merge, arrays are replaced):
 *
 *   BASE_TEMPLATE
 *     ← revenue model of the sector group   (how the business earns money)
 *     ← sector group default + admin config  (one BusinessCategory row)
 *     ← revenue model of the sub-type        (only when it differs from the group's)
 *     ← sub-type overrides
 *
 * A business stores its sector group in Business.businessType and the optional
 * sub-type key in Business.businessSubType.
 */

export const TEMPLATE_VERSION = 2;

/** KPI formulas the frontend knows how to compute. */
export const KPI_FORMULAS = [
  'gross_margin',          // gross profit / revenue
  'net_margin',            // net profit / revenue
  'cogs_ratio',            // cost of goods sold / revenue (e.g. food cost %)
  'revenue_per_employee',  // revenue / total employees (profile)
  'revenue_per_unit',      // revenue / profile field named by `field`
  'expense_ratio',         // operating expenses / revenue
  'receivables_ratio',     // unpaid sales / revenue
  'average_sale',          // revenue / number of sales
  'revenue_per_asset',     // revenue / registered assets (falls back to profile field named by `field`)
  'asset_utilisation'      // average % of days registered assets were in use (rentals / trips linked to them)
];

export const BASE_TEMPLATE = {
  version: TEMPLATE_VERSION,
  icon: 'briefcase',
  description: 'General business that sells products or services.',
  revenueModel: 'trading',
  sells: 'goods', // goods | services | mixed
  tracksStock: true,
  terms: {
    customer: 'Customer',
    customers: 'Customers',
    supplier: 'Supplier',
    product: 'Product',
    products: 'Products',
    sale: 'Sale',
    sales: 'Sales',
    purchase: 'Purchase',
    purchases: 'Purchases'
  },
  journals: {
    sales: { enabled: true, label: 'Sales' },
    purchases: { enabled: true, label: 'Purchases' },
    cash_in: { enabled: true, label: 'Cash In' },
    cash_out: { enabled: true, label: 'Cash Out & Expenses' },
    other: { enabled: true, label: 'Activities & Milestones' }
  },
  units: ['pcs', 'kgs', 'l', 'box', 'bag', 'packs', 'dozen', 'meters', 'tons', 'pairs', 'm²', 'other'],
  customerSegments: [
    { value: 'retail', label: 'Individual / walk-in' },
    { value: 'wholesale', label: 'Wholesale / reseller' },
    { value: 'institution', label: 'Institution / company' }
  ],
  /** Extra operating-expense categories on top of the standard list. */
  expenseCategories: [],
  milestoneCategories: ['Milestone', 'License / permit', 'New contract', 'Training', 'Expansion'],
  equipmentCategories: [
    'Technology & Computers',
    'Storage & Refrigeration',
    'Logistics & Transport',
    'Power & Backup Energy',
    'Manufacturing & Tools',
    'Office Furniture & Fixtures',
    'Other Assets'
  ],
  /** Extra fields shown on the Business Profile, saved under operational.sectorDetails. */
  profileFields: [],
  kpis: [
    { key: 'gross_margin', label: 'Gross margin', formula: 'gross_margin' },
    { key: 'expense_ratio', label: 'Expenses as % of revenue', formula: 'expense_ratio' },
    { key: 'average_sale', label: 'Average sale', formula: 'average_sale' }
  ],
  /** Sub-types offered under this sector group: { key, label, description?, revenueModel?, overrides? }. */
  subTypes: []
};

/* ------------------------------------------------------------------ */
/* Revenue models: how a business earns money. They set the shape of   */
/* the books (stock or not, what a "sale" is, units, headline KPIs).   */
/* ------------------------------------------------------------------ */

const clientTerms = { customer: 'Client', customers: 'Clients' };

export const REVENUE_MODELS = {
  trading: {
    label: 'Buy and resell goods',
    description: 'Buys stock and sells it on. Stock and gross margin matter most.',
    defaults: {}
  },
  producing: {
    label: 'Make and sell goods',
    description: 'Turns raw materials into finished goods.',
    defaults: {
      sells: 'goods',
      tracksStock: true,
      terms: { purchase: 'Raw material purchase', purchases: 'Raw materials' },
      journals: { purchases: { enabled: true, label: 'Raw Materials' } },
      kpis: [
        { key: 'gross_margin', label: 'Gross margin', formula: 'gross_margin' },
        { key: 'cogs_ratio', label: 'Production cost %', formula: 'cogs_ratio' },
        { key: 'revenue_per_employee', label: 'Revenue per employee', formula: 'revenue_per_employee' }
      ]
    }
  },
  growing: {
    label: 'Grow or raise and sell',
    description: 'Crops, livestock and fish, sold by harvest or by head.',
    defaults: {
      sells: 'goods',
      tracksStock: true,
      terms: { customer: 'Buyer', customers: 'Buyers', product: 'Produce', products: 'Produce', sale: 'Harvest sale', sales: 'Harvest sales', purchase: 'Input purchase', purchases: 'Inputs' },
      journals: { purchases: { enabled: true, label: 'Farm Inputs' }, sales: { enabled: true, label: 'Harvest Sales' } },
      units: ['kgs', 'tons', 'bag', 'l', 'crates', 'heads', 'trays', 'pcs', 'other']
    }
  },
  project: {
    label: 'Projects and contracts',
    description: 'Paid per project or contract, often in stages. Materials go into the job, not onto a shelf.',
    defaults: {
      sells: 'services',
      tracksStock: false,
      terms: { ...clientTerms, product: 'Service', products: 'Services', sale: 'Invoice', sales: 'Invoices', purchase: 'Materials purchase', purchases: 'Materials' },
      journals: { sales: { enabled: true, label: 'Client Invoices' }, purchases: { enabled: true, label: 'Materials' }, other: { enabled: true, label: 'Projects & Milestones' } },
      units: ['lump sum', 'stage', 'm²', 'meters', 'day', 'month', 'service', 'other'],
      customerSegments: [
        { value: 'private', label: 'Private client' },
        { value: 'company', label: 'Company' },
        { value: 'government', label: 'Government / tender' },
        { value: 'ngo', label: 'NGO / project' }
      ],
      milestoneCategories: ['Tender submitted', 'Contract signed', 'Advance received', 'Stage completed', 'Final handover'],
      profileFields: [{ key: 'activeProjects', label: 'Active projects', type: 'number' }],
      kpis: [
        { key: 'net_margin', label: 'Net margin', formula: 'net_margin' },
        { key: 'receivables_ratio', label: 'Invoices not paid yet', formula: 'receivables_ratio' },
        { key: 'revenue_per_project', label: 'Revenue per active project', formula: 'revenue_per_unit', field: 'activeProjects' }
      ]
    }
  },
  rental: {
    label: 'Rent out assets',
    description: 'Earns from vehicles, machines or property that clients use for a period.',
    defaults: {
      sells: 'services',
      tracksStock: false,
      terms: { ...clientTerms, product: 'Rental item', products: 'Rental items', sale: 'Rental', sales: 'Rentals', purchase: 'Supply purchase', purchases: 'Supplies & upkeep' },
      journals: { sales: { enabled: true, label: 'Rentals & Hires' }, purchases: { enabled: true, label: 'Supplies & Upkeep' } },
      units: ['day', 'week', 'month', 'hour', 'km', 'event', 'other'],
      customerSegments: [
        { value: 'individual', label: 'Individual' },
        { value: 'company', label: 'Company / contract' },
        { value: 'tenant', label: 'Long-term tenant' },
        { value: 'government', label: 'Government / NGO' }
      ],
      expenseCategories: ['Repairs & servicing', 'Asset insurance', 'Cleaning & preparation'],
      milestoneCategories: ['Asset added', 'Asset inspected', 'Long-term contract signed', 'Asset retired'],
      profileFields: [{ key: 'rentalAssets', label: 'Assets available to rent', type: 'number', placeholder: 'e.g. 6 cars, 12 houses' }],
      kpis: [
        { key: 'revenue_per_asset', label: 'Revenue per rental asset', formula: 'revenue_per_asset', field: 'rentalAssets' },
        { key: 'asset_utilisation', label: 'Assets in use (% of days)', formula: 'asset_utilisation' },
        { key: 'net_margin', label: 'Net margin', formula: 'net_margin' }
      ]
    }
  },
  job_card: {
    label: 'Repair and service jobs',
    description: 'Each job charges labour plus the parts used. Spare parts are kept in stock.',
    defaults: {
      sells: 'mixed',
      tracksStock: true,
      terms: { ...clientTerms, product: 'Service / part', products: 'Services & parts', sale: 'Job', sales: 'Jobs', purchase: 'Parts purchase', purchases: 'Spare parts' },
      journals: { sales: { enabled: true, label: 'Jobs & Repairs' }, purchases: { enabled: true, label: 'Spare Parts & Supplies' } },
      units: ['job', 'hour', 'pcs', 'set', 'l', 'meters', 'other'],
      customerSegments: [
        { value: 'individual', label: 'Individual' },
        { value: 'company', label: 'Company / fleet' },
        { value: 'contract', label: 'Maintenance contract' },
        { value: 'insurance', label: 'Insurance claim' }
      ],
      milestoneCategories: ['Maintenance contract signed', 'Technician certified', 'New workshop equipment'],
      profileFields: [{ key: 'technicians', label: 'Technicians / mechanics', type: 'number' }],
      kpis: [
        { key: 'gross_margin', label: 'Gross margin (labour + parts)', formula: 'gross_margin' },
        { key: 'average_sale', label: 'Average job', formula: 'average_sale' },
        { key: 'revenue_per_technician', label: 'Revenue per technician', formula: 'revenue_per_unit', field: 'technicians' }
      ]
    }
  },
  trips: {
    label: 'Trips and deliveries',
    description: 'Paid per trip, distance or load.',
    defaults: {
      sells: 'services',
      tracksStock: false,
      terms: { ...clientTerms, product: 'Trip / service', products: 'Trips & services', sale: 'Trip', sales: 'Trips', purchase: 'Supply purchase', purchases: 'Supplies' },
      journals: { sales: { enabled: true, label: 'Trips & Hires' }, purchases: { enabled: true, label: 'Supplies' } },
      units: ['trip', 'km', 'day', 'tons', 'parcel', 'seat', 'other'],
      expenseCategories: ['Fuel', 'Vehicle insurance', 'Vehicle repairs & tyres', 'Parking & road fees'],
      profileFields: [{ key: 'fleetSize', label: 'Vehicles in fleet', type: 'number' }],
      kpis: [
        { key: 'revenue_per_vehicle', label: 'Revenue per vehicle', formula: 'revenue_per_asset', field: 'fleetSize' },
        { key: 'expense_ratio', label: 'Running costs as % of revenue', formula: 'expense_ratio' },
        { key: 'net_margin', label: 'Net margin', formula: 'net_margin' }
      ]
    }
  },
  time_fees: {
    label: 'Time, sessions and fees',
    description: 'Paid for time, expertise, sessions or recurring fees.',
    defaults: {
      sells: 'services',
      tracksStock: false,
      terms: { ...clientTerms, product: 'Service', products: 'Services', sale: 'Invoice', sales: 'Invoices', purchase: 'Supply purchase', purchases: 'Supplies' },
      journals: { purchases: { enabled: true, label: 'Supplies' } },
      units: ['service', 'hour', 'session', 'day', 'month', 'other'],
      kpis: [
        { key: 'net_margin', label: 'Net margin', formula: 'net_margin' },
        { key: 'revenue_per_employee', label: 'Revenue per employee', formula: 'revenue_per_employee' },
        { key: 'receivables_ratio', label: 'Invoices not paid yet', formula: 'receivables_ratio' }
      ]
    }
  },
  hospitality: {
    label: 'Prepare and serve',
    description: 'Food, drinks and rooms served to guests.',
    defaults: {
      sells: 'mixed',
      tracksStock: true,
      terms: { customer: 'Guest', customers: 'Guests', product: 'Menu item', products: 'Menu items', purchase: 'Ingredient purchase', purchases: 'Ingredients' },
      journals: { purchases: { enabled: true, label: 'Ingredients & Supplies' } },
      units: ['plate', 'pcs', 'kgs', 'l', 'bottle', 'room-night', 'other']
    }
  },
  exchange: {
    label: 'Currency exchange',
    description: 'Buys and sells currencies. Profit is the spread between buying and selling rates.',
    defaults: {
      sells: 'goods',
      tracksStock: true,
      terms: { ...clientTerms, product: 'Currency', products: 'Currencies', sale: 'Currency sale', sales: 'Currency sold', purchase: 'Currency purchase', purchases: 'Currency bought' },
      journals: { sales: { enabled: true, label: 'Currency Sold' }, purchases: { enabled: true, label: 'Currency Bought' } },
      units: ['USD', 'EUR', 'GBP', 'KES', 'UGX', 'TZS', 'BIF', 'CDF', 'AED', 'other'],
      customerSegments: [
        { value: 'individual', label: 'Individual' },
        { value: 'traveller', label: 'Traveller / tourist' },
        { value: 'business', label: 'Business / trader' }
      ],
      expenseCategories: ['Cash transport & security', 'BNR license & compliance'],
      milestoneCategories: ['License renewal (BNR)', 'Compliance inspection', 'New branch opened'],
      kpis: [
        { key: 'gross_margin', label: 'Exchange spread (margin)', formula: 'gross_margin' },
        { key: 'average_sale', label: 'Average transaction', formula: 'average_sale' },
        { key: 'expense_ratio', label: 'Costs as % of revenue', formula: 'expense_ratio' }
      ]
    }
  },
  commission: {
    label: 'Commissions and agency fees',
    description: 'Earns a commission or fee on deals or transactions made for others.',
    defaults: {
      sells: 'services',
      tracksStock: false,
      terms: { ...clientTerms, product: 'Service', products: 'Services', sale: 'Commission', sales: 'Commissions', purchase: 'Supply purchase', purchases: 'Supplies' },
      journals: { sales: { enabled: true, label: 'Commissions & Fees' }, purchases: { enabled: true, label: 'Supplies' } },
      units: ['transaction', 'deal', 'service', 'month', 'other'],
      kpis: [
        { key: 'net_margin', label: 'Net margin', formula: 'net_margin' },
        { key: 'average_sale', label: 'Average commission', formula: 'average_sale' },
        { key: 'expense_ratio', label: 'Costs as % of revenue', formula: 'expense_ratio' }
      ]
    }
  }
};

export const REVENUE_MODEL_KEYS = Object.keys(REVENUE_MODELS);

const sub = (key, label, revenueModel, extra = {}) => ({ key, label, ...(revenueModel ? { revenueModel } : {}), ...extra });

/* ------------------------------------------------------------------ */
/* Sector groups (one BusinessCategory row each) and their sub-types.  */
/* ------------------------------------------------------------------ */

export const DEFAULT_TEMPLATES = {
  'Retail & Wholesale': {
    icon: 'store',
    revenueModel: 'trading',
    description: 'Shops, supermarkets, wholesalers, distributors and suppliers buying and reselling goods.',
    expenseCategories: ['Shop supplies & packaging'],
    profileFields: [
      { key: 'outlets', label: 'Number of shops / outlets', type: 'number' },
      { key: 'floorArea', label: 'Shop floor area', type: 'number', unit: 'm²' }
    ],
    kpis: [
      { key: 'gross_margin', label: 'Gross margin', formula: 'gross_margin' },
      { key: 'receivables_ratio', label: 'Sales not paid yet', formula: 'receivables_ratio' },
      { key: 'revenue_per_outlet', label: 'Revenue per outlet', formula: 'revenue_per_unit', field: 'outlets' }
    ],
    subTypes: [
      sub('retail_shop', 'Retail shop / boutique'),
      sub('supermarket', 'Supermarket / mini-market'),
      sub('wholesale', 'Wholesale & distribution'),
      sub('supplier', 'Supplier to institutions & tenders'),
      sub('hardware', 'Hardware & building materials'),
      sub('electronics', 'Electronics & phones shop'),
      sub('import_export', 'Import & export')
    ]
  },
  'Agriculture & Agribusiness': {
    icon: 'sprout',
    revenueModel: 'growing',
    description: 'Crop and livestock farming, fish farming, cooperatives and agro-dealers.',
    customerSegments: [
      { value: 'retail', label: 'Market / individual buyer' },
      { value: 'cooperative', label: 'Cooperative' },
      { value: 'processor', label: 'Processor / exporter' },
      { value: 'institution', label: 'Institution / school' }
    ],
    expenseCategories: ['Seeds & seedlings', 'Fertilizer & pesticides', 'Animal feed & vet', 'Casual farm labour', 'Irrigation'],
    milestoneCategories: ['Planting', 'Harvest', 'Season start', 'Certification', 'Cooperative meeting'],
    equipmentCategories: ['Tractors & tillers', 'Irrigation equipment', 'Storage & drying', 'Processing machines', 'Transport', 'Other Assets'],
    profileFields: [
      { key: 'landSizeHa', label: 'Land under cultivation', type: 'number', unit: 'ha' },
      { key: 'mainCrops', label: 'Main crops / livestock', type: 'text', placeholder: 'e.g. maize, beans, dairy cows' },
      { key: 'seasonsPerYear', label: 'Growing seasons per year', type: 'number' }
    ],
    kpis: [
      { key: 'gross_margin', label: 'Gross margin', formula: 'gross_margin' },
      { key: 'revenue_per_ha', label: 'Revenue per hectare', formula: 'revenue_per_unit', field: 'landSizeHa' },
      { key: 'expense_ratio', label: 'Input & running costs as % of revenue', formula: 'expense_ratio' }
    ],
    subTypes: [
      sub('crops', 'Crop farming'),
      sub('horticulture', 'Horticulture (fruit, vegetables, flowers)'),
      sub('livestock', 'Livestock & dairy', null, {
        overrides: {
          profileFields: [
            { key: 'herdSize', label: 'Animals (heads)', type: 'number' },
            { key: 'mainCrops', label: 'Main livestock', type: 'text', placeholder: 'e.g. dairy cows, goats, pigs' }
          ],
          kpis: [
            { key: 'gross_margin', label: 'Gross margin', formula: 'gross_margin' },
            { key: 'revenue_per_head', label: 'Revenue per animal', formula: 'revenue_per_unit', field: 'herdSize' },
            { key: 'expense_ratio', label: 'Feed & running costs as % of revenue', formula: 'expense_ratio' }
          ]
        }
      }),
      sub('poultry', 'Poultry'),
      sub('fish', 'Fish farming & fishing'),
      sub('cooperative', 'Farmer cooperative'),
      sub('agro_dealer', 'Agro-dealer (inputs shop)', 'trading')
    ]
  },
  'Food Services & Hospitality': {
    icon: 'utensils',
    revenueModel: 'hospitality',
    description: 'Restaurants, cafés, bars, hotels and catering.',
    customerSegments: [
      { value: 'dine_in', label: 'Dine-in' },
      { value: 'takeaway', label: 'Takeaway / delivery' },
      { value: 'event', label: 'Event / catering' },
      { value: 'corporate', label: 'Corporate account' }
    ],
    expenseCategories: ['Cooking gas & charcoal', 'Kitchen supplies', 'Cleaning & laundry'],
    milestoneCategories: ['Health inspection', 'Menu launch', 'Event hosted', 'License renewal'],
    equipmentCategories: ['Kitchen equipment', 'Refrigeration', 'Furniture & seating', 'Bar equipment', 'Power & Backup Energy', 'Other Assets'],
    profileFields: [
      { key: 'seats', label: 'Seats / covers', type: 'number' },
      { key: 'rooms', label: 'Rooms (hotels)', type: 'number' }
    ],
    kpis: [
      { key: 'food_cost', label: 'Food cost %', formula: 'cogs_ratio' },
      { key: 'revenue_per_seat', label: 'Revenue per seat', formula: 'revenue_per_unit', field: 'seats' },
      { key: 'average_sale', label: 'Average bill', formula: 'average_sale' }
    ],
    subTypes: [
      sub('restaurant', 'Restaurant'),
      sub('cafe_bar', 'Café / bar'),
      sub('hotel', 'Hotel / lodge / guest house', null, {
        overrides: {
          kpis: [
            { key: 'revenue_per_room', label: 'Revenue per room', formula: 'revenue_per_unit', field: 'rooms' },
            { key: 'gross_margin', label: 'Gross margin', formula: 'gross_margin' },
            { key: 'average_sale', label: 'Average bill', formula: 'average_sale' }
          ]
        }
      }),
      sub('catering', 'Catering & event food')
    ]
  },
  'Manufacturing & Production': {
    icon: 'factory',
    revenueModel: 'producing',
    description: 'Workshops and factories turning raw materials into finished goods.',
    expenseCategories: ['Machine power & fuel', 'Packaging', 'Quality testing'],
    milestoneCategories: ['Production run', 'Certification (RSB)', 'New product line', 'Machine installed'],
    equipmentCategories: ['Production machines', 'Tools', 'Power & Backup Energy', 'Storage', 'Transport', 'Other Assets'],
    profileFields: [
      { key: 'monthlyCapacity', label: 'Monthly production capacity', type: 'text', placeholder: 'e.g. 5,000 bottles' },
      { key: 'certifications', label: 'Certifications', type: 'text', placeholder: 'e.g. RSB S-Mark' }
    ],
    subTypes: [
      sub('agro_processing', 'Agro & food processing'),
      sub('beverages', 'Beverages & drinking water'),
      sub('bakery', 'Bakery & confectionery'),
      sub('furniture', 'Furniture & carpentry'),
      sub('metal_works', 'Metal works & welding'),
      sub('textiles', 'Tailoring, textiles & leather'),
      sub('cosmetics', 'Soap, cosmetics & chemicals'),
      sub('construction_materials', 'Bricks, blocks & construction materials'),
      sub('printing', 'Printing & packaging')
    ]
  },
  'Construction & Real Estate': {
    icon: 'building',
    revenueModel: 'project',
    description: 'Contractors, surveyors, designers, property developers, landlords and estate agents.',
    expenseCategories: ['Site labour', 'Equipment hire', 'Permits & inspections'],
    equipmentCategories: ['Construction machinery', 'Survey instruments', 'Tools', 'Vehicles', 'Scaffolding', 'Other Assets'],
    profileFields: [
      { key: 'activeProjects', label: 'Active projects', type: 'number' },
      { key: 'contractorClass', label: 'Contractor category / license', type: 'text' }
    ],
    subTypes: [
      sub('building', 'Building contractor'),
      sub('civil_works', 'Road & civil works'),
      sub('finishing', 'Finishing works (painting, tiling, plumbing)'),
      sub('surveying', 'Land surveying & mapping', null, {
        overrides: {
          units: ['plot', 'hectare', 'lump sum', 'day', 'service', 'other'],
          expenseCategories: ['Field transport', 'Survey consumables', 'Land registry fees'],
          profileFields: [
            { key: 'activeProjects', label: 'Active assignments', type: 'number' },
            { key: 'contractorClass', label: 'Surveyor license number', type: 'text' }
          ]
        }
      }),
      sub('design', 'Architecture & engineering design'),
      sub('property_development', 'Property development & sales'),
      sub('property_rental', 'Property rental (houses, offices, shops)', 'rental', {
        overrides: {
          terms: { customer: 'Tenant', customers: 'Tenants', product: 'Property / unit', products: 'Properties & units', sale: 'Rent', sales: 'Rent' },
          journals: { sales: { enabled: true, label: 'Rent Collected' } },
          units: ['month', 'quarter', 'year', 'day', 'other'],
          expenseCategories: ['Property repairs', 'Property tax & fees', 'Security & cleaning'],
          profileFields: [{ key: 'rentalAssets', label: 'Rentable units', type: 'number', placeholder: 'e.g. 12 apartments' }],
          kpis: [
            { key: 'revenue_per_unit', label: 'Rent per unit', formula: 'revenue_per_asset', field: 'rentalAssets' },
            { key: 'receivables_ratio', label: 'Rent not paid yet', formula: 'receivables_ratio' },
            { key: 'net_margin', label: 'Net margin', formula: 'net_margin' }
          ]
        }
      }),
      sub('real_estate_agency', 'Real estate agency / broker', 'commission')
    ]
  },
  'Installation, Repair & Maintenance': {
    icon: 'wrench',
    revenueModel: 'job_card',
    description: 'Garages, machinery maintenance, electrical, plumbing, cooling and electronics repair.',
    expenseCategories: ['Workshop consumables', 'Tools & small equipment', 'Technician transport'],
    equipmentCategories: ['Workshop machines', 'Diagnostic equipment', 'Tools', 'Service vehicles', 'Power & Backup Energy', 'Other Assets'],
    subTypes: [
      sub('garage', 'Garage & vehicle repair', null, {
        overrides: { terms: { product: 'Service / spare part', products: 'Services & spare parts' } }
      }),
      sub('machinery', 'Machinery & equipment maintenance'),
      sub('electrical', 'Electrical installation'),
      sub('plumbing', 'Plumbing & water systems'),
      sub('cooling', 'Refrigeration & air-conditioning'),
      sub('electronics_repair', 'Phone, computer & electronics repair'),
      sub('security_systems', 'CCTV, networks & security systems')
    ]
  },
  'Rental & Equipment Hire': {
    icon: 'key',
    revenueModel: 'rental',
    description: 'Car rental, machinery hire, tents and event equipment, tools and storage space.',
    equipmentCategories: ['Vehicles', 'Machinery', 'Event equipment', 'Tools', 'Other Assets'],
    subTypes: [
      sub('car_rental', 'Car rental', null, {
        overrides: {
          expenseCategories: ['Fuel', 'Vehicle insurance', 'Vehicle repairs & tyres', 'Driver allowances'],
          profileFields: [{ key: 'rentalAssets', label: 'Vehicles for hire', type: 'number' }],
          kpis: [
            { key: 'revenue_per_vehicle', label: 'Revenue per vehicle', formula: 'revenue_per_asset', field: 'rentalAssets' },
            { key: 'asset_utilisation', label: 'Vehicles in use (% of days)', formula: 'asset_utilisation' },
            { key: 'net_margin', label: 'Net margin', formula: 'net_margin' }
          ]
        }
      }),
      sub('machinery_hire', 'Construction & farm machinery hire'),
      sub('event_equipment', 'Tents, chairs & event equipment'),
      sub('tools_hire', 'Tools & equipment hire'),
      sub('storage', 'Storage & warehousing')
    ]
  },
  'Transport & Logistics': {
    icon: 'truck',
    revenueModel: 'trips',
    description: 'Moto, taxi, bus, trucking, courier, clearing and logistics companies.',
    customerSegments: [
      { value: 'individual', label: 'Individual passenger' },
      { value: 'company', label: 'Company contract' },
      { value: 'parcel', label: 'Parcel / courier' }
    ],
    milestoneCategories: ['Vehicle added', 'Inspection passed', 'Route launched', 'Contract signed'],
    equipmentCategories: ['Vehicles', 'Motorcycles', 'Trucks & trailers', 'Tracking devices', 'Other Assets'],
    profileFields: [
      { key: 'fleetSize', label: 'Vehicles in fleet', type: 'number' },
      { key: 'routes', label: 'Main routes / areas', type: 'text' }
    ],
    subTypes: [
      sub('moto', 'Moto taxi'),
      sub('taxi', 'Taxi & ride-hailing'),
      sub('bus', 'Bus & passenger transport'),
      sub('trucking', 'Trucking & freight'),
      sub('courier', 'Courier & delivery'),
      sub('clearing', 'Clearing & forwarding', 'time_fees')
    ]
  },
  'Financial Services (Forex & Agents)': {
    icon: 'coins',
    revenueModel: 'exchange',
    description: 'Forex bureaus, mobile money and banking agents, and insurance agents.',
    equipmentCategories: ['Safes & cash handling', 'Technology & Computers', 'Security systems', 'Office Furniture & Fixtures', 'Other Assets'],
    profileFields: [{ key: 'branches', label: 'Branches / outlets', type: 'number' }],
    subTypes: [
      sub('forex', 'Forex bureau'),
      sub('momo_agent', 'Mobile money & banking agent', 'commission', {
        overrides: {
          expenseCategories: ['Float top-up fees', 'Cash transport & security'],
          profileFields: [{ key: 'branches', label: 'Agent points / outlets', type: 'number' }]
        }
      }),
      sub('insurance_agent', 'Insurance agent / broker', 'commission')
    ]
  },
  'Energy & Utilities': {
    icon: 'zap',
    revenueModel: 'trading',
    description: 'Solar and other clean energy, cooking gas, fuel stations and water supply.',
    expenseCategories: ['Delivery & distribution', 'Safety & compliance'],
    equipmentCategories: ['Storage tanks & cylinders', 'Pumps & dispensers', 'Delivery vehicles', 'Power & Backup Energy', 'Other Assets'],
    subTypes: [
      sub('solar', 'Solar products & installation', 'job_card'),
      // Green / clean energy
      sub('mini_grid', 'Mini-grid, small hydro & off-grid power', null, {
        overrides: { units: ['kWh', 'connection', 'month', 'other'] }
      }),
      sub('biogas', 'Biogas systems & digesters', 'job_card'),
      sub('clean_cooking', 'Clean cookstoves, briquettes & pellets', 'producing', {
        overrides: { units: ['pcs', 'kgs', 'bag', 'tons', 'other'] }
      }),
      sub('ev_sales', 'Electric vehicle sales (cars, motorcycles, bikes)', 'trading', {
        overrides: {
          units: ['pcs', 'set', 'other'],
          terms: { product: 'Vehicle', products: 'Vehicles & parts' }
        }
      }),
      sub('e_mobility', 'E-mobility & battery swapping', 'rental', {
        overrides: { units: ['swap', 'day', 'month', 'other'] }
      }),
      sub('energy_efficiency', 'Energy efficiency & green consulting', 'time_fees'),
      // Conventional supply
      sub('cooking_gas', 'Cooking gas distribution'),
      sub('fuel_station', 'Fuel station'),
      sub('water', 'Water supply & kiosks', null, { overrides: { units: ['l', 'jerrycan', 'm³', 'month', 'other'] } })
    ]
  },
  'Mining & Quarrying': {
    icon: 'pickaxe',
    revenueModel: 'producing',
    description: 'Stone quarries, sand and aggregates, and small-scale mineral mining.',
    terms: { purchase: 'Supply purchase', purchases: 'Supplies & explosives' },
    journals: { purchases: { enabled: true, label: 'Mining Supplies' } },
    units: ['tons', 'm³', 'trip', 'kgs', 'other'],
    expenseCategories: ['Site labour', 'Fuel & machine power', 'Royalties & mining fees', 'Land rehabilitation'],
    milestoneCategories: ['License renewal (RMB)', 'Inspection', 'New site opened', 'Export shipment'],
    equipmentCategories: ['Excavation machinery', 'Crushers', 'Trucks', 'Tools', 'Other Assets'],
    profileFields: [{ key: 'licenseNumber', label: 'Mining / quarry license number', type: 'text' }],
    subTypes: [
      sub('quarry', 'Stone quarry & aggregates'),
      sub('sand', 'Sand extraction'),
      sub('minerals', 'Mineral mining (3Ts, gold)')
    ]
  },
  'Technology & Digital Services': {
    icon: 'laptop',
    revenueModel: 'time_fees',
    description: 'Software, IT support, digital agencies and online services.',
    expenseCategories: ['Software subscriptions', 'Hosting & cloud', 'Internet & data'],
    milestoneCategories: ['Product release', 'Client onboarded', 'Contract signed', 'Certification'],
    profileFields: [{ key: 'activeClients', label: 'Active clients', type: 'number' }],
    subTypes: [
      sub('software', 'Software development'),
      sub('it_support', 'IT support & services'),
      sub('digital_marketing', 'Digital marketing & design'),
      sub('cyber_cafe', 'Cyber café & business centre')
    ]
  },
  'Professional Services': {
    icon: 'briefcase',
    revenueModel: 'time_fees',
    description: 'Consultants, accountants, lawyers, agencies and other advisory firms.',
    expenseCategories: ['Professional fees & memberships'],
    profileFields: [{ key: 'activeClients', label: 'Active clients', type: 'number' }],
    subTypes: [
      sub('accounting', 'Accounting & tax'),
      sub('legal', 'Legal services'),
      sub('consulting', 'Business consulting'),
      sub('recruitment', 'Recruitment & HR')
    ]
  },
  'Cleaning, Security & Facility Services': {
    icon: 'shield',
    revenueModel: 'time_fees',
    description: 'Cleaning, security guards, laundry, fumigation and landscaping.',
    units: ['month', 'visit', 'day', 'm²', 'service', 'kgs', 'other'],
    customerSegments: [
      { value: 'household', label: 'Household' },
      { value: 'company', label: 'Company / office' },
      { value: 'institution', label: 'Institution / government' }
    ],
    expenseCategories: ['Cleaning chemicals & supplies', 'Uniforms & protective gear', 'Staff transport'],
    milestoneCategories: ['Contract signed', 'Contract renewed', 'Staff trained'],
    profileFields: [{ key: 'activeContracts', label: 'Active service contracts', type: 'number' }],
    kpis: [
      { key: 'net_margin', label: 'Net margin', formula: 'net_margin' },
      { key: 'revenue_per_contract', label: 'Revenue per contract', formula: 'revenue_per_unit', field: 'activeContracts' },
      { key: 'receivables_ratio', label: 'Invoices not paid yet', formula: 'receivables_ratio' }
    ],
    subTypes: [
      sub('cleaning', 'Cleaning services'),
      sub('security', 'Security guards'),
      sub('laundry', 'Laundry & dry cleaning'),
      sub('fumigation', 'Fumigation & pest control'),
      sub('landscaping', 'Landscaping & gardening')
    ]
  },
  'Waste Management & Recycling': {
    icon: 'recycle',
    revenueModel: 'time_fees',
    description: 'Waste collection, recycling and recovered materials.',
    units: ['month', 'trip', 'household', 'kgs', 'tons', 'other'],
    customerSegments: [
      { value: 'household', label: 'Household' },
      { value: 'company', label: 'Company / market' },
      { value: 'institution', label: 'Institution / district' }
    ],
    expenseCategories: ['Fuel', 'Dumping site fees', 'Protective gear'],
    equipmentCategories: ['Collection trucks', 'Sorting & baling machines', 'Bins & containers', 'Other Assets'],
    profileFields: [{ key: 'clientsServed', label: 'Clients served', type: 'number' }],
    subTypes: [
      sub('collection', 'Waste collection'),
      sub('recycling', 'Recycling & recovered materials', 'producing')
    ]
  },
  'Health & Personal Care': {
    icon: 'heart',
    revenueModel: 'time_fees',
    sells: 'mixed',
    tracksStock: true,
    description: 'Clinics, pharmacies, salons, barbers and spas.',
    terms: { product: 'Service / product', products: 'Services & products' },
    journals: { purchases: { enabled: true, label: 'Supplies & Stock' } },
    units: ['service', 'session', 'pcs', 'box', 'bottle', 'other'],
    customerSegments: [
      { value: 'walk_in', label: 'Walk-in client' },
      { value: 'regular', label: 'Regular client' },
      { value: 'insured', label: 'Insured (RSSB / private)' }
    ],
    expenseCategories: ['Medical & beauty supplies', 'Cleaning & sterilisation', 'Staff commissions'],
    milestoneCategories: ['License renewal', 'Inspection', 'New service launched'],
    equipmentCategories: ['Medical / salon equipment', 'Furniture', 'Power & Backup Energy', 'Other Assets'],
    profileFields: [
      { key: 'serviceRooms', label: 'Rooms / chairs', type: 'number' },
      { key: 'licenseNumber', label: 'Professional license number', type: 'text' }
    ],
    kpis: [
      { key: 'gross_margin', label: 'Gross margin', formula: 'gross_margin' },
      { key: 'revenue_per_chair', label: 'Revenue per room / chair', formula: 'revenue_per_unit', field: 'serviceRooms' },
      { key: 'average_sale', label: 'Average visit', formula: 'average_sale' }
    ],
    subTypes: [
      sub('clinic', 'Clinic / health centre'),
      sub('dental', 'Dental clinic'),
      sub('lab', 'Laboratory & diagnostics'),
      sub('pharmacy', 'Pharmacy', 'trading', {
        overrides: {
          terms: { customer: 'Client', customers: 'Clients', product: 'Medicine', products: 'Medicines' },
          journals: { purchases: { enabled: true, label: 'Medicine Stock' } },
          units: ['pcs', 'box', 'bottle', 'strip', 'other']
        }
      }),
      sub('salon', 'Salon & barbershop'),
      sub('spa', 'Spa & wellness')
    ]
  },
  'Education & Training': {
    icon: 'graduation',
    revenueModel: 'time_fees',
    description: 'Schools, nurseries, training centres, driving schools and tutoring.',
    terms: { customer: 'Student / parent', customers: 'Students', product: 'Course / fee', products: 'Courses & fees', sale: 'Fee payment', sales: 'Fees' },
    journals: { sales: { enabled: true, label: 'Fees & Enrolment' } },
    units: ['term', 'month', 'course', 'session', 'student', 'other'],
    customerSegments: [
      { value: 'day', label: 'Day student' },
      { value: 'boarding', label: 'Boarding student' },
      { value: 'sponsored', label: 'Sponsored / scholarship' },
      { value: 'corporate', label: 'Corporate training' }
    ],
    expenseCategories: ['Teaching materials', 'School feeding', 'Exams & certification'],
    milestoneCategories: ['Term start', 'Exams', 'Graduation', 'Accreditation'],
    equipmentCategories: ['Classroom furniture', 'Computers & lab equipment', 'School transport', 'Other Assets'],
    profileFields: [
      { key: 'students', label: 'Enrolled students', type: 'number' },
      { key: 'classrooms', label: 'Classrooms', type: 'number' }
    ],
    kpis: [
      { key: 'revenue_per_student', label: 'Revenue per student', formula: 'revenue_per_unit', field: 'students' },
      { key: 'receivables_ratio', label: 'Fees not paid yet', formula: 'receivables_ratio' },
      { key: 'net_margin', label: 'Net margin', formula: 'net_margin' }
    ],
    subTypes: [
      sub('nursery', 'Nursery & pre-school'),
      sub('school', 'Primary / secondary school'),
      sub('tvet', 'Vocational / TVET centre'),
      sub('driving_school', 'Driving school'),
      sub('tutoring', 'Tutoring & short courses')
    ]
  },
  'Tourism & Creative Industries': {
    icon: 'palette',
    revenueModel: 'time_fees',
    sells: 'mixed',
    description: 'Tour operators, guides, artists, crafts, media and events.',
    terms: { product: 'Tour / product', products: 'Tours & products', sale: 'Booking', sales: 'Bookings' },
    journals: { sales: { enabled: true, label: 'Bookings & Sales' } },
    units: ['booking', 'person', 'day', 'pcs', 'service', 'other'],
    customerSegments: [
      { value: 'local', label: 'Local client' },
      { value: 'international', label: 'International visitor' },
      { value: 'agency', label: 'Agency / partner' }
    ],
    expenseCategories: ['Park & entry fees', 'Materials & props', 'Commissions to agents'],
    milestoneCategories: ['Event held', 'Exhibition', 'Partnership signed', 'Season start'],
    kpis: [
      { key: 'net_margin', label: 'Net margin', formula: 'net_margin' },
      { key: 'average_sale', label: 'Average booking', formula: 'average_sale' },
      { key: 'expense_ratio', label: 'Costs as % of revenue', formula: 'expense_ratio' }
    ],
    subTypes: [
      sub('tour_operator', 'Tour operator & travel agency'),
      sub('guide', 'Tour guide'),
      sub('events', 'Events & wedding planning', 'project'),
      sub('media', 'Photography, video & media', 'project'),
      sub('crafts', 'Arts, crafts & fashion design', 'producing')
    ]
  },
  'Other Services': {
    icon: 'grid',
    revenueModel: 'time_fees',
    sells: 'mixed',
    tracksStock: true,
    description: 'Any other kind of business.'
  }
};

/** Sector groups in the order they are offered (used by the seed and the built-in allow-list). */
export const SECTOR_GROUPS = Object.keys(DEFAULT_TEMPLATES);

const isPlainObject = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** Deep merge where arrays are replaced, not concatenated. */
export const mergeTemplate = (base, override) => {
  if (!isPlainObject(override)) return base;
  const out = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (value === undefined || value === null) continue;
    out[key] = isPlainObject(value) && isPlainObject(base[key]) ? mergeTemplate(base[key], value) : value;
  }
  return out;
};

const findDefault = (businessType) => {
  const key = Object.keys(DEFAULT_TEMPLATES).find((k) => k.toLowerCase() === String(businessType || '').trim().toLowerCase());
  return key ? DEFAULT_TEMPLATES[key] : null;
};

const modelKey = (key) => (REVENUE_MODELS[key] ? key : 'trading');
const modelDefaults = (key) => REVENUE_MODELS[modelKey(key)].defaults;

/**
 * Full template for a sector group, optionally narrowed to one of its sub-types.
 * Unknown sub-type keys are ignored (the group template is returned).
 */
export const resolveTemplate = (businessType, storedConfig, subTypeKey = null) => {
  const group = mergeTemplate(findDefault(businessType) || {}, storedConfig || {});
  const groupModel = modelKey(group.revenueModel);

  let template = mergeTemplate(mergeTemplate(BASE_TEMPLATE, modelDefaults(groupModel)), group);
  template.revenueModel = groupModel;

  const subTypes = Array.isArray(template.subTypes) ? template.subTypes : [];
  const wanted = String(subTypeKey || '').trim().toLowerCase();
  const chosen = wanted ? subTypes.find((s) => String(s.key).toLowerCase() === wanted) : null;

  if (chosen) {
    const subModel = chosen.revenueModel ? modelKey(chosen.revenueModel) : groupModel;
    if (subModel !== groupModel) template = mergeTemplate(template, modelDefaults(subModel));
    template = mergeTemplate(template, chosen.overrides || {});
    if (chosen.description) template.description = chosen.description;
    template.revenueModel = subModel;
  }

  template.revenueModelLabel = REVENUE_MODELS[template.revenueModel].label;
  // Sub-type list without the (heavy) overrides, each with its resolved revenue model.
  template.subTypes = subTypes.map((s) => {
    const model = s.revenueModel ? modelKey(s.revenueModel) : groupModel;
    return {
      key: s.key,
      label: s.label,
      ...(s.description ? { description: s.description } : {}),
      revenueModel: model,
      revenueModelLabel: REVENUE_MODELS[model].label
    };
  });
  template.subType = chosen ? template.subTypes.find((s) => s.key === chosen.key) : null;
  return template;
};

/** Validates an admin-submitted config; throws a readable message on problems. */
export const validateTemplateConfig = (config, { allowSubTypes = true } = {}) => {
  if (config === undefined || config === null) return null;
  if (!isPlainObject(config)) throw new Error('Template config must be an object');
  const str = (v) => typeof v === 'string';
  const strArray = (v) => Array.isArray(v) && v.every(str);
  if (config.sells && !['goods', 'services', 'mixed'].includes(config.sells)) throw new Error('sells must be goods, services or mixed');
  if (config.revenueModel !== undefined && !REVENUE_MODEL_KEYS.includes(config.revenueModel)) {
    throw new Error(`revenueModel must be one of: ${REVENUE_MODEL_KEYS.join(', ')}`);
  }
  for (const key of ['units', 'expenseCategories', 'milestoneCategories', 'equipmentCategories']) {
    if (config[key] !== undefined && !strArray(config[key])) throw new Error(`${key} must be a list of text values`);
  }
  if (config.terms !== undefined) {
    if (!isPlainObject(config.terms) || !Object.values(config.terms).every(str)) throw new Error('terms must map words to text');
  }
  if (config.customerSegments !== undefined) {
    if (!Array.isArray(config.customerSegments) || !config.customerSegments.every((s) => isPlainObject(s) && str(s.value) && str(s.label))) {
      throw new Error('customerSegments must be a list of { value, label }');
    }
  }
  if (config.profileFields !== undefined) {
    if (!Array.isArray(config.profileFields) || !config.profileFields.every((f) => isPlainObject(f) && str(f.key) && str(f.label) && ['text', 'number'].includes(f.type))) {
      throw new Error('profileFields must be a list of { key, label, type: text|number }');
    }
  }
  if (config.kpis !== undefined) {
    if (!Array.isArray(config.kpis) || !config.kpis.every((k) => isPlainObject(k) && str(k.key) && str(k.label) && KPI_FORMULAS.includes(k.formula))) {
      throw new Error(`kpis must be a list of { key, label, formula } with formula one of: ${KPI_FORMULAS.join(', ')}`);
    }
  }
  if (config.journals !== undefined) {
    if (!isPlainObject(config.journals)) throw new Error('journals must be an object');
    for (const [k, v] of Object.entries(config.journals)) {
      if (!['sales', 'purchases', 'cash_in', 'cash_out', 'other'].includes(k)) throw new Error(`Unknown journal "${k}"`);
      if (!isPlainObject(v)) throw new Error(`journals.${k} must be { enabled, label }`);
    }
  }
  if (config.subTypes !== undefined) {
    if (!allowSubTypes) throw new Error('A sub-type cannot have its own sub-types');
    if (!Array.isArray(config.subTypes)) throw new Error('subTypes must be a list');
    const seen = new Set();
    for (const s of config.subTypes) {
      if (!isPlainObject(s) || !str(s.key) || !/^[a-z0-9_]{2,40}$/.test(s.key) || !str(s.label) || !s.label.trim()) {
        throw new Error('subTypes must be a list of { key (lowercase letters, digits, _), label }');
      }
      if (seen.has(s.key)) throw new Error(`Duplicate sub-type key "${s.key}"`);
      seen.add(s.key);
      if (s.revenueModel !== undefined && !REVENUE_MODEL_KEYS.includes(s.revenueModel)) {
        throw new Error(`subTypes.${s.key}.revenueModel must be one of: ${REVENUE_MODEL_KEYS.join(', ')}`);
      }
      if (s.overrides !== undefined) {
        try {
          validateTemplateConfig(s.overrides, { allowSubTypes: false });
        } catch (error) {
          throw new Error(`subTypes.${s.key}.overrides: ${error.message}`);
        }
      }
    }
  }
  if (JSON.stringify(config).length > 40000) throw new Error('Template config is too large');
  return config;
};
