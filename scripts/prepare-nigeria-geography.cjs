// Run explicitly after downloading the attributed sources documented in shared/geography-sources.json.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const root = path.resolve(__dirname, ".."),
  source = path.join(root, ".local/geography-sources");
const raw = fs.readFileSync(path.join(source, "lgas.json"));
const gazetteer = fs.readFileSync(path.join(source, "geonames/NG.txt"));
const canonical = JSON.parse(raw),
  rows = gazetteer
    .toString("utf8")
    .trim()
    .split("\n")
    .map((line) => line.replace(/\r$/, "").split("\t"));
const expected = {
  Abia: 17,
  Adamawa: 21,
  "Akwa Ibom": 31,
  Anambra: 21,
  Bauchi: 20,
  Bayelsa: 8,
  Benue: 23,
  Borno: 27,
  "Cross River": 18,
  Delta: 25,
  Ebonyi: 13,
  Edo: 18,
  Ekiti: 16,
  Enugu: 17,
  "Federal Capital Territory": 6,
  Gombe: 11,
  Imo: 27,
  Jigawa: 27,
  Kaduna: 23,
  Kano: 44,
  Katsina: 34,
  Kebbi: 21,
  Kogi: 21,
  Kwara: 16,
  Lagos: 20,
  Nasarawa: 13,
  Niger: 25,
  Ogun: 20,
  Ondo: 18,
  Osun: 30,
  Oyo: 33,
  Plateau: 17,
  Rivers: 23,
  Sokoto: 23,
  Taraba: 16,
  Yobe: 17,
  Zamfara: 14,
};
const norm = (value) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/state|local government area|local government|municipal/g, "")
    .replace(/[^a-z0-9]/g, "");
const aliases = {
  "Obi Ngwa": "Obi Nwga",
  Osisioma: "Osisioma Ngwa",
  Lamurde: "Larmurde",
  Toungo: "Teungo",
  Yenagoa: "Yenegoa",
  Otukpo: "Oturkpo",
  Igueben: "Iguegben",
  Abuja: "Municipal Area Council",
  Shongom: "Shomgom",
  "Ezinihitte Mbaise": "Ezinihitte",
  Onuimo: "Unuimo",
  "Malam Madori": "Malam Maduri",
  "Sule Tankarkar": "Sule Tankakar",
  Kubau: "Kuban",
  "Garun Malam": "Garum Mallam",
  Nasarawa: "Nassarawa",
  Aliero: "Aleiro",
  "Danko-Wasagu": "Wasagu-Danko",
  Somolu: "Shomolu",
  Munya: "Muya",
  "Yewa North": "Egbado North",
  "Yewa South": "Egbado South",
  Ayedaade: "Aiyedade",
  "Ilesa East": "Ilesha East",
  "Ilesa West": "Ilesha West",
  Oorelope: "Orelope",
  Emohua: "Emuoha",
  Omuma: "Omumma",
  Bade: "Barde",
  Tarmuwa: "Tarmua",
};
const states = [],
  admin2 = rows.filter((r) => r[7] === "ADM2"),
  mappings = new Map();
const townDir = path.join(root, "frontend/src/data/towns");
fs.mkdirSync(townDir, { recursive: true });
fs.mkdirSync(path.join(root, "shared"), { recursive: true });
for (const [name, count] of Object.entries(expected)) {
  const admin1 = rows.find((r) => r[7] === "ADM1" && norm(r[1]) === norm(name));
  if (!admin1) throw new Error("Missing state: " + name);
  const lgas = canonical.filter((l) => l.state_name === name);
  if (
    lgas.length !== count ||
    new Set(lgas.map((l) => norm(l.name))).size !== count
  )
    throw new Error("LGA count/duplicate mismatch: " + name);
  const state = { name, code: lgas[0].state_code, lgas: [] };
  for (const lga of lgas) {
    let matches = admin2.filter(
      (r) => r[10] === admin1[10] && norm(r[1]) === norm(lga.name),
    );
    if (!matches.length)
      matches = admin2.filter(
        (r) =>
          r[10] === admin1[10] &&
          norm(r[1]) === norm(aliases[lga.name] || lga.name),
      );
    if (!matches.length)
      throw new Error(
        "Missing independent LGA match: " + name + "/" + lga.name,
      );
    const label =
      name === "Federal Capital Territory" && lga.name === "Abuja"
        ? "Abuja Municipal"
        : lga.name;
    for (const match of matches)
      mappings.set(`${match[10]}:${match[11]}`, {
        state: state.code,
        lga: label,
      });
    state.lgas.push({
      name: label,
      latitude: Number(matches[0][4]),
      longitude: Number(matches[0][5]),
    });
  }
  state.lgas.sort((a, b) => a.name.localeCompare(b.name));
  states.push(state);
}
const towns = Object.fromEntries(states.map((s) => [s.code, {}]));
let included = 0;
for (const row of rows) {
  if (
    row[6] !== "P" ||
    ![
      "PPL",
      "PPLA",
      "PPLA2",
      "PPLA3",
      "PPLA4",
      "PPLC",
      "PPLL",
      "PPLX",
    ].includes(row[7]) ||
    row[1].length > 80
  )
    continue;
  const parent = mappings.get(`${row[10]}:${row[11]}`);
  if (!parent) continue;
  const values = (towns[parent.state][parent.lga] ||= new Set());
  values.add(row[1]);
}
for (const state of states) {
  const values = Object.fromEntries(
    state.lgas.map((l) => [
      l.name,
      [...(towns[state.code][l.name] || [])].sort((a, b) => a.localeCompare(b)),
    ]),
  );
  included += Object.values(values).reduce((sum, v) => sum + v.length, 0);
  fs.writeFileSync(
    path.join(townDir, state.code + ".json"),
    JSON.stringify(values),
  );
}
const dataset = {
  version: 1,
  country: "Nigeria",
  stateCount: 36,
  territoryCount: 1,
  lgaCount: 774,
  states,
};
fs.writeFileSync(
  path.join(root, "shared/nigeria.json"),
  JSON.stringify(dataset),
);
fs.copyFileSync(
  path.join(source, "LGA-LICENSE.txt"),
  path.join(root, "shared/NIGERIA-LGA-LICENSE.txt"),
);
const provenance = {
  retrieved: "2026-12-02",
  sources: [
    {
      url: "https://github.com/xosasx/nigerian-local-government-areas",
      license: "MIT",
      sha256: createHash("sha256").update(raw).digest("hex"),
    },
    {
      url: "https://download.geonames.org/export/dump/NG.zip",
      license: "CC BY 4.0",
      attribution: "GeoNames geographical database",
      sha256: createHash("sha256").update(gazetteer).digest("hex"),
    },
    {
      url: "https://www.fcthighcourt.gov.ng/wp-content/uploads/2022/01/Nigeria_Constitution_1999_en.pdf",
      purpose:
        "First Schedule: states and council structure; names have normalized contemporary spelling",
    },
    {
      url: "https://inecnigeria.org/about/state-offices/",
      purpose: "Independent per-state council counts",
    },
  ],
  checks: {
    states: states.length,
    lgas: states.reduce((n, s) => n + s.lgas.length, 0),
    everyLgaMatchedToGazetteer: true,
    townSuggestions: included,
  },
  aliases,
  limitations:
    "Town suggestions are populated-place records matched by GeoNames administrative codes, not a complete settlement register. Historic/inaccurate gazetteer associations may exist. Manual entry is always available. Coordinates are representative points, not council boundaries; nearest-council detection is only a suggestion.",
};
fs.writeFileSync(
  path.join(root, "shared/geography-sources.json"),
  JSON.stringify(provenance, null, 2),
);
console.log(JSON.stringify(provenance.checks));
