// Every district of Nepal (77), with its province, and the other spellings they arrive in.
// Pure: no imports, so node --test loads it and client components may use it.
//
// The names are the canonical ones: where src/data/nepal-addresses.ts lists a district it is
// spelled exactly as there ("Kavre", "Nawalparasi (Bardaghat Susta West)"), so a district chosen
// here matches the address data. The courier list (src/data/hsn-districts.ts) and the map
// geocoder spell some of them differently; canonicalDistrict() maps all of those to one name.

export interface NepalDistrict { name: string; province: string }

const P = {
  koshi: 'Koshi Province', madhesh: 'Madhesh Province', bagmati: 'Bagmati Province', gandaki: 'Gandaki Province',
  lumbini: 'Lumbini Province', karnali: 'Karnali Province', sudur: 'Sudurpashchim Province',
} as const

const BY_PROVINCE: [string, string[]][] = [
  [P.koshi, ['Bhojpur', 'Dhankuta', 'Ilam', 'Jhapa', 'Khotang', 'Morang', 'Okhaldhunga', 'Panchthar', 'Sankhuwasabha', 'Solukhumbu', 'Sunsari', 'Taplejung', 'Terhathum', 'Udayapur']],
  [P.madhesh, ['Bara', 'Dhanusha', 'Mahottari', 'Parsa', 'Rautahat', 'Saptari', 'Sarlahi', 'Siraha']],
  [P.bagmati, ['Bhaktapur', 'Chitwan', 'Dhading', 'Dolakha', 'Kathmandu', 'Kavre', 'Lalitpur', 'Makwanpur', 'Nuwakot', 'Ramechhap', 'Rasuwa', 'Sindhuli', 'Sindhupalchok']],
  [P.gandaki, ['Baglung', 'Gorkha', 'Kaski', 'Lamjung', 'Manang', 'Mustang', 'Myagdi', 'Nawalparasi East', 'Parbat', 'Syangja', 'Tanahu']],
  [P.lumbini, ['Arghakhanchi', 'Banke', 'Bardiya', 'Dang', 'Gulmi', 'Kapilbastu', 'Nawalparasi (Bardaghat Susta West)', 'Palpa', 'Pyuthan', 'Rolpa', 'Rukum East', 'Rupandehi']],
  [P.karnali, ['Dailekh', 'Dolpa', 'Humla', 'Jajarkot', 'Jumla', 'Kalikot', 'Mugu', 'Rukum West', 'Salyan', 'Surkhet']],
  [P.sudur, ['Achham', 'Baitadi', 'Bajhang', 'Bajura', 'Dadeldhura', 'Darchula', 'Doti', 'Kailali', 'Kanchanpur']],
]

export const NEPAL_DISTRICTS: NepalDistrict[] = BY_PROVINCE.flatMap(([province, names]) => names.map(name => ({ name, province })))

/** The 77 names, A to Z. */
export const NEPAL_DISTRICT_NAMES: string[] = NEPAL_DISTRICTS.map(d => d.name).sort((a, b) => a.localeCompare(b))

/** Lower case, letters and digits only; a trailing "district" is dropped ("Kathmandu District"). */
export function districtKey(s: string): string {
  return String(s ?? '').toLowerCase().replace(/\bdistrict\b/g, ' ').replace(/[^a-z0-9]/g, '')
}

// Other spellings -> canonical name. Keys are districtKey() values.
const ALIASES: Record<string, string> = {
  // The courier list and the full official names.
  kavrepalanchok: 'Kavre', kavrepalanchowk: 'Kavre', kabhrepalanchok: 'Kavre', kabhrepalanchowk: 'Kavre', kabhre: 'Kavre',
  nawalparasiwest: 'Nawalparasi (Bardaghat Susta West)', westnawalparasi: 'Nawalparasi (Bardaghat Susta West)',
  nawalparasibardaghatsustawest: 'Nawalparasi (Bardaghat Susta West)', bardaghatsustawest: 'Nawalparasi (Bardaghat Susta West)',
  parasi: 'Nawalparasi (Bardaghat Susta West)',
  nawalparasieast: 'Nawalparasi East', eastnawalparasi: 'Nawalparasi East', nawalparasibardaghatsustaeast: 'Nawalparasi East',
  bardaghatsustaeast: 'Nawalparasi East', nawalpur: 'Nawalparasi East',
  rukumeast: 'Rukum East', eastrukum: 'Rukum East', easternrukum: 'Rukum East',
  rukumwest: 'Rukum West', westrukum: 'Rukum West', westernrukum: 'Rukum West',
  // What the map geocoder and people write.
  makawanpur: 'Makwanpur', chitawan: 'Chitwan', tanahun: 'Tanahu', sindhupalchowk: 'Sindhupalchok',
  kapilvastu: 'Kapilbastu', dhanusa: 'Dhanusha', terathum: 'Terhathum', tehrathum: 'Terhathum', tehrathhum: 'Terhathum',
  udaypur: 'Udayapur', sankhuwasava: 'Sankhuwasabha', arghakhachi: 'Arghakhanchi', pachthar: 'Panchthar', panchthar: 'Panchthar',
  dolkha: 'Dolakha', ramechap: 'Ramechhap', dadeldhura: 'Dadeldhura', dadeldura: 'Dadeldhura', kavre: 'Kavre',
  dangdeukhuri: 'Dang', ilaam: 'Ilam', accham: 'Achham', bardia: 'Bardiya', sindhupalchauk: 'Sindhupalchok', kanchanpur: 'Kanchanpur',
}

const BY_KEY: Map<string, string> = new Map([
  ...Object.entries(ALIASES),
  ...NEPAL_DISTRICTS.map(d => [districtKey(d.name), d.name] as [string, string]),
])

/** The canonical name of a district however it is spelled, or undefined when it is not one. */
export function canonicalDistrict(name: string | null | undefined): string | undefined {
  if (!name) return undefined
  return BY_KEY.get(districtKey(name))
}
