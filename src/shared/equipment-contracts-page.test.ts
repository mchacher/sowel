// ============================================================
// The reference page of the equipment contracts (spec 271)
//
// docs/technical/data-model/contracts.md and its French copy show the table of
// equipment-contracts.ts. This test fails when they no longer say the same. To
// write them again:
//
//   UPDATE_DOCS=1 npx vitest run src/shared/equipment-contracts-page.test.ts
//
// The sentences are here, not in the table, which the interface loads. A new
// type without its sentence does not compile; a new role without one fails.
// ============================================================

import { readFileSync, writeFileSync } from "node:fs";
import { format } from "prettier";
import { describe, expect, it } from "vitest";
import {
  EQUIPMENT_CONTRACTS,
  type ContractRole,
  type EquipmentContract,
  type RolePresence,
} from "./equipment-contracts.js";
import type { EquipmentType } from "./types.js";

/** English, then French. */
type Text = readonly [en: string, fr: string];
type Lang = 0 | 1;

const PRESENCE: Record<RolePresence, Text> = {
  required: ["**Required**", "**Requis**"],
  "if-published": ["If published", "Si publié"],
  computed: ["Worked out by Sowel", "Calculé par Sowel"],
  "by-hand": ["Added by hand", "Ajouté à la main"],
};

const FAMILIES: readonly { id: string; name: Text; types: readonly EquipmentType[] }[] = [
  {
    id: "lights-and-plugs",
    name: ["Lights and plugs", "Lumières et prises"],
    types: ["light_onoff", "light_dimmable", "light_color", "switch", "button"],
  },
  {
    id: "openings",
    name: ["Shutters, doors and gates", "Volets, portes et portail"],
    types: ["shutter", "awning", "door", "window", "gate", "pool_cover"],
  },
  {
    id: "sensors-and-weather",
    name: ["Sensors and weather", "Capteurs et météo"],
    types: ["sensor", "weather", "weather_forecast"],
  },
  {
    id: "heating-air-water",
    name: ["Heating, air and water", "Chauffage, air et eau"],
    types: ["thermostat", "heater", "water_heater", "vmc", "water_valve"],
  },
  {
    id: "pool",
    name: ["Pool", "Piscine"],
    types: ["pool_pump", "pool_heat_pump"],
  },
  {
    id: "energy",
    name: ["Energy", "Énergie"],
    types: [
      "energy_meter",
      "main_energy_meter",
      "energy_production_meter",
      "solar_panel",
      "home_battery",
      "ups",
    ],
  },
  {
    id: "car",
    name: ["Electric car", "Voiture électrique"],
    types: ["ev_charger", "electric_vehicle"],
  },
  {
    id: "machines-screens-cameras",
    name: ["Machines, screens and cameras", "Machines, écrans et caméras"],
    types: ["washing_machine", "appliance", "media_player", "display", "camera"],
  },
];

const ON_OFF_DEVICE: Text = [
  "a device with an on/off order",
  "un appareil avec une commande marche/arrêt",
];
const LIKE_A_SHUTTER: Text = ["the same devices as a shutter", "les mêmes appareils qu'un volet"];

/**
 * What the type is, and what Sowel does with it. `from`: the devices it is
 * offered for, where the contract has no `offeredFor` to say it.
 */
const TYPES: Record<EquipmentType, { about: Text; from?: Text }> = {
  light_onoff: {
    about: [
      "A light that turns on and off. The zone counts the lights that are on, and turns them all on or off.",
      "Une lumière qui s'allume et s'éteint. La zone compte les lumières allumées, et les allume ou les éteint toutes.",
    ],
    from: ON_OFF_DEVICE,
  },
  light_dimmable: {
    about: [
      "A light with a level. The zone can also set the level of all its lights.",
      "Une lumière dont l'intensité se règle. La zone peut aussi régler l'intensité de toutes ses lumières.",
    ],
    from: ON_OFF_DEVICE,
  },
  light_color: {
    about: [
      "A light with a level and a color. The zone treats it like a dimmable light.",
      "Une lumière dont l'intensité et la couleur se règlent. La zone la traite comme une lumière à variateur.",
    ],
    from: ON_OFF_DEVICE,
  },
  switch: {
    about: [
      "A plug, or a relay that drives something Sowel has no type for. Measuring is part of its job.",
      "Une prise, ou un relais qui commande une chose pour laquelle Sowel n'a pas de type. Mesurer fait partie de son travail.",
    ],
    from: ON_OFF_DEVICE,
  },
  button: {
    about: [
      "A wall button or a remote. A press can switch a mode, start a recipe or send an order.",
      "Un bouton mural ou une télécommande. Un appui peut changer de mode, lancer une recette ou envoyer une commande.",
    ],
  },
  shutter: {
    about: [
      "A roller shutter. The zone counts the open ones, and opens, stops or closes them all.",
      "Un volet roulant. La zone compte les volets ouverts, et les ouvre, les arrête ou les ferme tous.",
    ],
    from: [
      "a device with an order to move or a position to reach",
      "un appareil avec une commande de mouvement ou de position",
    ],
  },
  awning: {
    about: [
      "An awning. It works like a shutter, but the zone never counts it as one.",
      "Un store banne. Il fonctionne comme un volet, mais la zone ne le compte jamais comme tel.",
    ],
    from: LIKE_A_SHUTTER,
  },
  door: {
    about: [
      "A motorised door, a garage's for instance. The zone counts it as open unless it is known to be closed.",
      "Une porte motorisée, celle d'un garage par exemple. La zone la compte comme ouverte, sauf si elle la sait fermée.",
    ],
    from: LIKE_A_SHUTTER,
  },
  window: {
    about: [
      "A motorised window. It works like a door, and the zone counts it apart from the window contacts.",
      "Une fenêtre motorisée. Elle fonctionne comme une porte, et la zone la compte à part des contacts de fenêtre.",
    ],
    from: LIKE_A_SHUTTER,
  },
  gate: {
    about: [
      "A gate moved by an impulse: the same order opens, stops and closes it. The contacts say where it is.",
      "Un portail commandé par impulsion : la même commande l'ouvre, l'arrête et le ferme. Les contacts disent où il en est.",
    ],
    from: [
      "a device with an impulse or an on/off order, or with a contact",
      "un appareil avec une commande d'impulsion ou de marche/arrêt, ou avec un contact",
    ],
  },
  pool_cover: {
    about: [
      "The cover of a pool. It can close over a person, so its orders are its own: closing the shutters of a zone never moves it.",
      "Le volet d'une piscine. Il peut se refermer sur quelqu'un, donc ses commandes sont à part : fermer les volets d'une zone ne le fait jamais bouger.",
    ],
    from: LIKE_A_SHUTTER,
  },
  sensor: {
    about: [
      "Anything that measures or detects in a room. Its readings make the averages, the motion and the alarms of the zone.",
      "Tout ce qui mesure ou détecte dans une pièce. Ses données font les moyennes, le mouvement et les alertes de la zone.",
    ],
  },
  weather: {
    about: [
      "A weather station. The averages of the zone leave it out.",
      "Une station météo. Les moyennes de la zone n'en tiennent pas compte.",
    ],
  },
  weather_forecast: {
    about: [
      "The weather of the next five days. The table shows the first day. The others have the same roles, from `j2_` to `j5_`.",
      "La météo des cinq prochains jours. Le tableau montre le premier jour. Les autres ont les mêmes rôles, de `j2_` à `j5_`.",
    ],
    from: ["a device that publishes `j1_condition`", "un appareil qui publie `j1_condition`"],
  },
  thermostat: {
    about: [
      "A thermostat, an air conditioner or a stove: it is given a temperature to reach. The zone can set them all at once. The name `power` is there twice, for an order and for a reading.",
      "Un thermostat, une climatisation ou un poêle : on lui donne une température à atteindre. La zone peut tous les régler d'un coup. Le nom `power` y est deux fois, pour une commande et pour une donnée.",
    ],
    from: [
      "a device that has a `setpoint` or takes `set_setpoint`",
      "un appareil qui a un `setpoint` ou accepte `set_setpoint`",
    ],
  },
  heater: {
    about: [
      "An electric radiator driven by its pilot wire, through a relay or a pilot-wire module. One of the two required roles is enough. The zone sets the mode of all its radiators.",
      "Un radiateur électrique commandé par son fil pilote, avec un relais ou un module fil pilote. Un seul des deux rôles requis suffit. La zone règle le mode de tous ses radiateurs.",
    ],
  },
  water_heater: {
    about: [
      "A hot water tank switched by a relay. A second relay can be kept for the solar surplus. Measuring is part of its job.",
      "Un ballon d'eau chaude commandé par un relais. Un second relais peut être réservé au surplus solaire. Mesurer fait partie de son travail.",
    ],
    from: ON_OFF_DEVICE,
  },
  vmc: {
    about: [
      "A ventilation with one or two speeds, one relay for each. To change speed, Sowel turns one relay off before it turns the other on.",
      "Une ventilation à une ou deux vitesses, avec un relais pour chacune. Pour changer de vitesse, Sowel éteint un relais avant d'allumer l'autre.",
    ],
    from: [
      "a device with one or two on/off orders. In the order of their names, the first becomes `low` and the second `high`",
      "un appareil avec une ou deux commandes marche/arrêt. Dans l'ordre de leurs noms, la première devient `low` et la seconde `high`",
    ],
  },
  water_valve: {
    about: [
      "A garden valve. The zone counts the open ones and adds up their flow. The settings of an irrigation valve have names of their own: `duration`, `interval`, `capacity`, `cycles` and `autoCloseOnShortage`.",
      "Une vanne d'arrosage. La zone compte les vannes ouvertes et additionne leur débit. Les réglages d'une vanne d'irrigation ont leurs propres noms : `duration`, `interval`, `capacity`, `cycles` et `autoCloseOnShortage`.",
    ],
    from: [
      "a device that gives a flow or an irrigation setting",
      "un appareil qui donne un débit ou un réglage d'irrigation",
    ],
  },
  pool_pump: {
    about: [
      "The filtration pump of a pool, on a relay.",
      "La pompe de filtration d'une piscine, sur un relais.",
    ],
    from: ON_OFF_DEVICE,
  },
  pool_heat_pump: {
    about: [
      "The heat pump of a pool. It is given a water temperature to reach. It can also read the relay of the filtration pump, to know when the water flows.",
      "La pompe à chaleur d'une piscine. On lui donne une température d'eau à atteindre. Elle peut aussi lire le relais de la filtration, pour savoir quand l'eau circule.",
    ],
    from: [
      "a device that has a setpoint and a water temperature, and measures no room",
      "un appareil qui a une consigne et une température d'eau, et ne mesure aucune pièce",
    ],
  },
  energy_meter: {
    about: [
      "A meter on one circuit or one machine. It counts as a consumption of the house.",
      "Un compteur sur un circuit ou une machine. Il compte comme une consommation de la maison.",
    ],
  },
  main_energy_meter: {
    about: [
      "The meter between the house and the grid. A house has one.",
      "Le compteur entre la maison et le réseau. Une maison en a un seul.",
    ],
  },
  energy_production_meter: {
    about: [
      "The meter of what the solar panels produce. A house has one, and it never counts as a consumption.",
      "Le compteur de ce que produisent les panneaux solaires. Une maison en a un seul, et il ne compte jamais comme une consommation.",
    ],
  },
  solar_panel: {
    about: [
      "One solar panel, to follow it apart from the others. It never counts as a consumption.",
      "Un panneau solaire, pour le suivre à part des autres. Il ne compte jamais comme une consommation.",
    ],
    from: [
      "a device that measures a power and takes no order, or one channel of an inverter",
      "un appareil qui mesure une puissance et n'accepte aucune commande, ou une voie d'un onduleur solaire",
    ],
  },
  home_battery: {
    about: [
      "The battery of a house. It is neither a consumption nor a production. A house has one in service.",
      "La batterie d'une maison. Elle n'est ni une consommation, ni une production. Une maison en a une seule en service.",
    ],
    from: [
      "a device that gives the power of a battery, or a meter placed on one",
      "un appareil qui donne la puissance d'une batterie, ou un compteur placé sur elle",
    ],
  },
  ups: {
    about: [
      "A UPS, which keeps computers running during a power cut. Sowel only reads it.",
      "Un onduleur, qui garde les ordinateurs allumés pendant une coupure. Sowel le lit seulement.",
    ],
  },
  ev_charger: {
    about: [
      "A charging station for a car. A charger that says nothing of itself can be followed by a meter alone.",
      "Une borne de recharge pour une voiture. Une borne qui ne dit rien d'elle-même peut être suivie par un simple compteur.",
    ],
    from: [
      "a device that publishes `ev_vehicle_state` or takes `set_ev_charge_current`, or one that measures a power",
      "un appareil qui publie `ev_vehicle_state` ou accepte `set_ev_charge_current`, ou un appareil qui mesure une puissance",
    ],
  },
  electric_vehicle: {
    about: [
      "An electric car, as its maker's service describes it. It never counts as a consumption: the charger already measures it.",
      "Une voiture électrique, telle que le service du constructeur la décrit. Elle ne compte jamais comme une consommation : la borne la mesure déjà.",
    ],
    from: [
      "a device that publishes `ev_range`, `ev_plugged` or `ev_charging_state`",
      "un appareil qui publie `ev_range`, `ev_plugged` ou `ev_charging_state`",
    ],
  },
  washing_machine: {
    about: [
      "A machine that runs a cycle. Sowel reads it and never switches it.",
      "Une machine qui fait des cycles. Sowel la lit et ne la commande jamais.",
    ],
  },
  appliance: {
    about: [
      "Any other household machine, with the contract of a washing machine. A recipe can work out `state` from the power of a plug.",
      "Toute autre machine de la maison, avec le contrat d'un lave-linge. Une recette peut déduire `state` de la puissance d'une prise.",
    ],
  },
  media_player: {
    about: [
      "A TV, a soundbar or an amplifier. Nothing is required: one may only turn on and off.",
      "Une télévision, une barre de son ou un amplificateur. Rien n'est requis : un appareil peut ne savoir que s'allumer et s'éteindre.",
    ],
    from: [
      "a device with a volume, a source, a channel, a mute or remote keys",
      "un appareil avec un volume, une source, une chaîne, un mode muet ou des touches de télécommande",
    ],
  },
  display: {
    about: ["A small screen that shows the house.", "Un petit écran qui montre la maison."],
  },
  camera: {
    about: [
      "A camera. Sowel shows its picture and its video. What it detects, its light and its siren are left for the owner to add.",
      "Une caméra. Sowel montre son image et sa vidéo. Ce qu'elle détecte, son éclairage et sa sirène sont ajoutés par le propriétaire, s'il le veut.",
    ],
  },
};

/**
 * What each role is: `type.role` for one type, `role` for the others. An order
 * that has the name of a reading is `type.role!`. `metering` and `ownUse` are
 * the electric measures, on one line.
 */
const ROLES: Record<string, Text> = {
  state: ["On or off.", "Allumé ou éteint."],
  battery: [
    "The battery to replace. A low one raises an alarm.",
    "La pile à remplacer. Une pile faible déclenche une alerte.",
  ],
  position: [
    "How far it is open: 100 is open, 0 is closed.",
    "Son ouverture : 100 est ouvert, 0 est fermé.",
  ],
  metering: ["What it draws.", "Ce qu'il consomme."],
  ownUse: [
    "What it draws, on [two conditions](#own-use).",
    "Ce qu'il consomme, à [deux conditions](#own-use).",
  ],

  brightness: ["The level of the light.", "L'intensité de la lumière."],
  color: ["The color, in the format of the device.", "La couleur, dans le format de l'appareil."],
  color_temp: ["Warm or cool white.", "Blanc chaud ou froid."],
  solar_state: ["Whether the solar channel is on.", "Si le canal solaire est allumé."],
  solar: [
    "Turns the solar channel on or off. An ordinary on/off never reaches it.",
    "Allume ou éteint le canal solaire. Un marche/arrêt ordinaire ne l'atteint jamais.",
  ],
  action: [
    "The press, in the words of the device: single, double, hold.",
    "L'appui, avec les mots de l'appareil : simple, double, long.",
  ],

  "shutter.state": [
    "Open, close, stop. It is only an order: the position says where the shutter is.",
    "Ouvrir, fermer, arrêter. C'est seulement une commande : la position dit où en est le volet.",
  ],
  "shutter.battery": [
    "The battery of its module, when the module drives one motor.",
    "La pile de son module, quand le module commande un seul moteur.",
  ],
  "awning.state": [
    "Extend, retract, stop. `CLOSE` extends the awning, `OPEN` retracts it.",
    "Déployer, rétracter, arrêter. `CLOSE` déploie le store, `OPEN` le rétracte.",
  ],
  "awning.position": [
    "How far it is out: 100 is extended, 0 is retracted.",
    "Sa sortie : 100 est déployé, 0 est rétracté.",
  ],
  "awning.battery": [
    "The battery of its module, when the module drives one motor.",
    "La pile de son module, quand le module commande un seul moteur.",
  ],
  "door.state": [
    "Open, close, stop. It also says whether the door is open, closed, moving or in fault.",
    "Ouvrir, fermer, arrêter. Il dit aussi si la porte est ouverte, fermée, en mouvement ou en défaut.",
  ],
  "window.state": [
    "Open, close, stop. It also says whether the window is open, closed, moving or in fault.",
    "Ouvrir, fermer, arrêter. Il dit aussi si la fenêtre est ouverte, fermée, en mouvement ou en défaut.",
  ],
  "gate.command": [
    "The impulse that opens, stops or closes the gate.",
    "L'impulsion qui ouvre, arrête ou ferme le portail.",
  ],
  "gate.contact": [
    "The contacts that tell whether the gate is closed.",
    "Les contacts qui disent si le portail est fermé.",
  ],
  "gate.state": [
    "Where the gate is, from its contacts.",
    "Où en est le portail, d'après ses contacts.",
  ],
  "pool_cover.state": [
    "Open, close, stop. On a plain shutter module, Sowel gives the order the category of a pool cover.",
    "Ouvrir, fermer, arrêter. Sur un simple module de volet, Sowel donne à la commande la catégorie d'un volet de piscine.",
  ],
  "pool_cover.cover_state": [
    "Open, closed or in between, from the position.",
    "Ouvert, fermé ou entre les deux, d'après la position.",
  ],

  occupancy: ["Someone is there.", "Quelqu'un est là."],
  sensitivity: [
    "How easily the motion sensor reacts.",
    "La facilité avec laquelle le détecteur de mouvement réagit.",
  ],
  contact: [
    "The contact of a door or a window. `true` is closed.",
    "Le contact d'une porte ou d'une fenêtre. `true` veut dire fermé.",
  ],
  water_leak: ["A water leak.", "Une fuite d'eau."],
  smoke: ["Smoke.", "De la fumée."],
  "sensor.temperature": [
    "Only the air of the room, `temperature`, counts in the average of the zone.",
    "Seul l'air de la pièce, `temperature`, compte dans la moyenne de la zone.",
  ],
  "sensor.humidity": [
    "Only the air of the room, `humidity`, counts in the average of the zone.",
    "Seul l'air de la pièce, `humidity`, compte dans la moyenne de la zone.",
  ],
  pressure: ["The air pressure.", "La pression de l'air."],
  illuminance: ["How light the room is.", "La lumière dans la pièce."],
  co2: ["The CO₂ in the air.", "Le CO₂ dans l'air."],
  voc: ["The volatile compounds in the air.", "Les composés volatils dans l'air."],
  noise: ["The noise level.", "Le niveau de bruit."],

  "weather.temperature": [
    "Outside, or in the room of an indoor module.",
    "Dehors, ou dans la pièce d'un module intérieur.",
  ],
  "weather.humidity": [
    "Outside, or in the room of an indoor module.",
    "Dehors, ou dans la pièce d'un module intérieur.",
  ],
  wind_strength: [
    "The speed of the wind. Its direction and its gusts are kept too.",
    "La vitesse du vent. Sa direction et ses rafales sont gardées aussi.",
  ],
  rain: [
    "The rain of the hour. The totals of the station are kept too.",
    "La pluie de l'heure. Les cumuls de la station sont gardés aussi.",
  ],
  j1_condition: ["The weather expected.", "Le temps prévu."],
  j1_temp_max: [
    "The highest temperature. The lowest is `j1_temp_min`.",
    "La température la plus haute. La plus basse est `j1_temp_min`.",
  ],
  j1_rain_prob: ["The chance of rain, in %.", "La probabilité de pluie, en %."],
  j1_wind_gusts: ["The gusts expected.", "Les rafales prévues."],

  setpoint: ["The temperature to reach.", "La température à atteindre."],
  "thermostat.temperature": ["The temperature of the room.", "La température de la pièce."],
  outsideTemperature: ["The temperature outside.", "La température extérieure."],
  "thermostat.state": ["Whether it is on.", "S'il est en marche."],
  "thermostat.power!": ["Turns it on or off.", "L'allume ou l'éteint."],
  operationMode: [
    "Auto, heat, cool, dry, fan or off.",
    "Auto, chaud, froid, sec, ventilation ou arrêt.",
  ],
  "thermostat.power": ["What it draws now, in watts.", "Ce qu'il consomme maintenant, en watts."],
  "thermostat.humidity": [
    "The humidity of the room. It counts in the average of the zone.",
    "L'humidité de la pièce. Elle compte dans la moyenne de la zone.",
  ],

  "heater.state": [
    "The relay on the pilot wire. On is eco, off is comfort.",
    "Le relais du fil pilote. Allumé veut dire éco, éteint veut dire confort.",
  ],
  pilot_wire_mode: [
    "The order on the pilot wire, from comfort to off.",
    "L'ordre du fil pilote, de confort à arrêt.",
  ],
  "heater.ownUse": [
    "What the radiator draws, from a pilot-wire module or a clamp, [never from a relay](#own-use).",
    "Ce que le radiateur consomme, d'après un module fil pilote ou une pince, [jamais d'après un relais](#own-use).",
  ],

  water_temperature: ["The water of the tank.", "L'eau du ballon."],
  low: ["The low speed.", "La petite vitesse."],
  high: ["The high speed.", "La grande vitesse."],
  speed: [
    "The speed, from the two relays. It can also be set: `off`, `v1` or `v2`.",
    "La vitesse, d'après les deux relais. Elle peut aussi se régler : `off`, `v1` ou `v2`.",
  ],
  "water_valve.state": [
    "On is open, off is closed.",
    "Allumé veut dire ouverte, éteint veut dire fermée.",
  ],
  flow: ["The flow of water.", "Le débit d'eau."],

  runtime_daily: ["How long it has run today.", "Son temps de marche du jour."],
  "pool_heat_pump.temperature": ["The water of the pool.", "L'eau de la piscine."],
  mode: ["Its mode, in the maker's own words.", "Son mode, avec les mots du fabricant."],
  outdoor_temperature: ["The air outside.", "L'air extérieur."],
  "pool_heat_pump.state": [
    "The relay of the filtration pump. Here Sowel only reads it.",
    "Le relais de la pompe de filtration. Ici, Sowel le lit seulement.",
  ],

  "energy_meter.metering": ["What the circuit draws.", "Ce que le circuit consomme."],
  "main_energy_meter.metering": [
    "What the house takes from the grid. The power is negative when it sends some back.",
    "Ce que la maison prend au réseau. La puissance est négative quand elle en renvoie.",
  ],
  "energy_production_meter.metering": [
    "What the panels produce, as a positive value.",
    "Ce que les panneaux produisent, en valeur positive.",
  ],
  "solar_panel.metering": ["What the panel produces.", "Ce que le panneau produit."],
  "solar_panel.temperature": [
    "The temperature of the inverter.",
    "La température de l'onduleur solaire.",
  ],
  battery_power: [
    "Positive while it charges, negative while it discharges.",
    "Positive en charge, négative en décharge.",
  ],
  battery_level: ["Its charge, in %.", "Sa charge, en %."],
  battery_setpoint: [
    "The power asked of the battery, signed as `battery_power`: 0 is at rest. Only Sowel sends it.",
    "La puissance demandée à la batterie, de même signe que `battery_power` : 0, elle est au repos. Seul Sowel l'envoie.",
  ],
  cell_voltage_min: [
    "The voltage of its lowest cell. It falls when the battery is nearly empty, whatever its level says.",
    "La tension de sa cellule la plus basse. Elle chute quand la batterie est presque vide, quoi que dise son niveau.",
  ],
  cell_voltage_max: [
    "The voltage of its highest cell. A gap with the lowest one betrays a weak cell.",
    "La tension de sa cellule la plus haute. Un écart avec la plus basse trahit une cellule faible.",
  ],
  "home_battery.temperature": ["Its temperature.", "Sa température."],
  status: [
    "On mains, on battery, battery low and so on.",
    "Sur secteur, sur batterie, batterie faible, etc.",
  ],
  "ups.battery": ["The charge of its battery, in %.", "La charge de sa batterie, en %."],
  battery_runtime: ["How long it can still hold.", "Le temps pendant lequel il peut encore tenir."],
  load: [
    "The share of its nominal power in use, in %. Never watts.",
    "La part de sa puissance nominale utilisée, en %. Jamais des watts.",
  ],
  input_voltage: [
    "The voltage of the mains. The other voltages it gives are kept too.",
    "La tension du secteur. Les autres tensions qu'il donne sont gardées aussi.",
  ],
  ups_temperature: ["Its temperature.", "Sa température."],

  "ev_charger.state": ["Whether the charge is allowed.", "Si la charge est autorisée."],
  vehicle: [
    "What the charger sees of the car: unplugged, plugged in, charging.",
    "Ce que la borne voit de la voiture : débranchée, branchée, en charge.",
  ],
  charge_current: [
    "The current asked for. The one measured is `current`.",
    "Le courant demandé. Celui qui est mesuré est `current`.",
  ],
  session_energy: ["The energy since the car was plugged in.", "L'énergie depuis le branchement."],
  charger_temperature: ["Its temperature.", "Sa température."],
  "ev_charger.metering": ["What the charge draws.", "Ce que la charge consomme."],

  range: ["How far it can still go.", "La distance qu'elle peut encore faire."],
  plugged: ["Whether it is plugged in.", "Si elle est branchée."],
  charging_state: ["What the car says of its charge.", "Ce que la voiture dit de sa charge."],
  reported_at: ["When the car last reported.", "La date de son dernier relevé."],
  at_home: ["Whether it is at home.", "Si elle est à la maison."],
  mileage: ["The distance it has covered.", "Son kilométrage."],
  charge_limit: ["The level at which its charge stops.", "Le niveau auquel sa charge s'arrête."],
  charge_power: [
    "The power the car says it charges at.",
    "La puissance de charge que la voiture annonce.",
  ],
  "electric_vehicle.wake": ["Wakes the car.", "Réveille la voiture."],
  charge_start: ["Starts the charge.", "Démarre la charge."],
  refresh: [
    "Reads the car's latest report, without waking it.",
    "Relit le dernier relevé de la voiture, sans la réveiller.",
  ],

  "washing_machine.state": ["What the machine is doing.", "Ce que fait la machine."],
  "appliance.state": ["What the machine is doing.", "Ce que fait la machine."],
  on: [
    "On or off. The name `state` is taken by what the machine is doing.",
    "Allumée ou éteinte. Le nom `state` est pris par ce que fait la machine.",
  ],
  phase: ["Where the cycle is.", "L'étape du cycle."],
  progress: ["How much of the cycle is done, in %.", "L'avancement du cycle, en %."],
  remaining_time: ["The time left.", "Le temps restant."],
  cycle_energy: ["The energy since the cycle started.", "L'énergie depuis le début du cycle."],
  cycle_water: ["The water since the cycle started.", "L'eau depuis le début du cycle."],
  door: [
    "The door of the machine. It never counts as an open door of the room.",
    "La porte de la machine. Elle ne compte jamais comme une porte ouverte de la pièce.",
  ],

  input_source: ["The source.", "La source."],
  volume: ["The volume.", "Le volume."],
  mute: ["The sound is cut.", "Le son est coupé."],
  channel: ["The channel.", "La chaîne."],
  key: ["A key of the remote.", "Une touche de la télécommande."],

  "display.brightness": ["The brightness of the screen.", "La luminosité de l'écran."],
  language: ["The language of the screen.", "La langue de l'écran."],
  "display.wake": ["Wakes the screen.", "Réveille l'écran."],
  rssi: ["The strength of its radio signal.", "La force de son signal radio."],
  uptime: ["How long it has been running.", "Le temps depuis son démarrage."],
  firmware_version: ["The version of its software.", "La version de son logiciel."],

  snapshot_url: ["The still picture.", "L'image fixe."],
  stream_url: ["The live video.", "La vidéo en direct."],
  monitoring: ["Whether the camera watches.", "Si la caméra surveille."],
  own_detection: [
    "Whether the camera looks for movement. The picture stays when it does not.",
    "Si la caméra cherche les mouvements. L'image reste quand elle ne le fait pas.",
  ],
  presets: ["The positions saved in the camera.", "Les positions gardées dans la caméra."],
  preset_go: ["Goes to a saved position.", "Va à une position gardée."],
  preset_save: ["Saves the current position.", "Garde la position actuelle."],
  preset_delete: ["Deletes a saved position.", "Supprime une position gardée."],
  ptz: ["Turns the camera or zooms.", "Tourne la caméra ou zoome."],
  detection: [
    "What was just detected: a person, an animal, a vehicle, a movement.",
    "Ce qui vient d'être détecté : une personne, un animal, un véhicule, un mouvement.",
  ],
  light_mode: ["The mode of its light.", "Le mode de son éclairage."],
  siren: ["Sounds the siren.", "Déclenche la sirène."],
};

const HEAD: readonly Text[] = [
  ["Role", "Rôle"],
  ["What it is", "Ce que c'est"],
  ["Reading", "Donnée"],
  ["Order", "Commande"],
  ["Presence", "Présence"],
];

const WORDS = {
  or: [" or ", " ou "],
  offered: ["offered for", "proposé pour"],
  publishes: ["a device that publishes", "un appareil qui publie"],
  anyReading: ["any reading of the table", "une des données du tableau"],
  but: [" other than ", " autre que "],
  readings: [
    "The maker's other readings, published as `generic`, are kept under the name the device gives them.",
    "Les autres données du fabricant, publiées en `generic`, sont gardées sous le nom que leur donne l'appareil.",
  ],
  reserved: [
    "One named like a reading of the table, or like a figure Sowel works out, gets a number: `energy_day_2`.",
    "Celle qui porte le nom d'une donnée du tableau, ou d'un chiffre que Sowel calcule, reçoit un numéro : `energy_day_2`.",
  ],
  all: [
    "All the other orders of the device are kept too, and its `generic` readings, under the name the device gives them.",
    "Toutes les autres commandes de l'appareil sont gardées aussi, avec ses données en `generic`, sous le nom que leur donne l'appareil.",
  ],
  deviceNames: ["[Named by the device](#names):", "[Nommés par l'appareil](#names) :"],
} satisfies Record<string, Text>;

const LABELS = ["en", "fr"].map(
  (lang) =>
    JSON.parse(
      readFileSync(new URL(`../../ui/src/i18n/locales/${lang}.json`, import.meta.url), "utf8"),
    ) as Record<string, string>,
);
/** The name the interface gives the type. */
const label = (type: EquipmentType, l: Lang) => LABELS[l][`equipments.type.${type}`];

const code = (words: readonly string[]) => words.map((w) => `\`${w}\``);
const either = (words: readonly string[], l: Lang): string => {
  const all = code(words);
  const last = all.pop() ?? "";
  return all.length > 0 ? `${all.join(", ")}${WORDS.or[l]}${last}` : last;
};

const used = new Set<string>();
function meaning(type: EquipmentType, role: string, l: Lang): string {
  const key = [`${type}.${role}`, role].find((k) => Object.hasOwn(ROLES, k));
  if (!key) throw new Error(`Say what \`${role}\` is on ${type}, in ROLES`);
  used.add(key);
  return ROLES[key][l];
}

const MEASURES = ["power", "energy", "voltage", "current"];
const isMeasure = (r: ContractRole) => MEASURES.includes(r.role) && !!r.data;

function rows(type: EquipmentType, l: Lang): string[][] {
  const { roles } = EQUIPMENT_CONTRACTS[type];
  const out: string[][] = [];
  for (let at = 0; at < roles.length; at++) {
    const r = roles[at];
    let end = at;
    while (end < roles.length && isMeasure(roles[end]) && roles[end].ownUse === r.ownUse) end++;
    if (end - at > 1) {
      const names = code(roles.slice(at, end).map((m) => m.role)).join(", ");
      const what = meaning(type, r.ownUse ? "ownUse" : "metering", l);
      out.push([names, what, names, "", PRESENCE[r.presence][l]]);
      at = end - 1;
      continue;
    }
    const order = !r.data && roles.some((o) => o.role === r.role && o.data);
    out.push([
      code([r.role])[0],
      meaning(type, order ? `${r.role}!` : r.role, l),
      either(r.data ?? [], l),
      either(r.order ?? [], l),
      PRESENCE[r.presence][l],
    ]);
  }
  return out;
}

function offeredFor(type: EquipmentType, { offeredFor, roles }: EquipmentContract, l: Lang) {
  const { from } = TYPES[type];
  // One of the two: a sentence beside the list would repeat it, and drift.
  if (!offeredFor === !from) throw new Error(`${type}: \`from\`, or \`offeredFor\` in the table`);
  if (!offeredFor) return `${WORDS.offered[l]} ${from![l]}.`;
  const readings = [...new Set(roles.flatMap((r) => r.data ?? []))];
  const others = readings.filter((c) => !offeredFor.includes(c));
  const what =
    offeredFor.length > 4 && offeredFor.every((c) => readings.includes(c))
      ? WORDS.anyReading[l] + (others.length > 0 ? WORDS.but[l] + either(others, l) : "")
      : either(offeredFor, l);
  return `${WORDS.offered[l]} ${WORDS.publishes[l]} ${what}.`;
}

function block(type: EquipmentType, l: Lang): string {
  const contract = EQUIPMENT_CONTRACTS[type];
  const table = [HEAD.map((h) => h[l]), HEAD.map(() => "---"), ...rows(type, l)];
  // The two relays of a ventilation are named by a rule: its sentence says it.
  const named =
    type === "vmc" ? [] : contract.roles.filter((r) => r.naming === "device" && !isMeasure(r));
  return [
    `### ${label(type, l)} { #${type} }`,
    TYPES[type].about[l],
    `${code([type])[0]}, ${offeredFor(type, contract, l)}`,
    table.map((r) => `| ${r.join(" | ")} |`).join("\n"),
    [
      ...(contract.extras ? [WORDS[contract.extras][l]] : []),
      ...(contract.reserved ? [WORDS.reserved[l]] : []),
      ...(named.length > 0
        ? [`${WORDS.deviceNames[l]} ${code(named.map((r) => r.role)).join(", ")}.`]
        : []),
    ].join(" "),
  ]
    .filter(Boolean)
    .join("\n\n");
}

function reference(l: Lang): string {
  const cards = FAMILIES.map(
    ({ id, name, types }) =>
      `- [${name[l]}](#${id})\n\n    ${types.map((t) => `[${label(t, l)}](#${t})`).join("<br>")}`,
  );
  return [
    "<!-- prettier-ignore-start -->",
    '<div class="grid cards sowel-links" markdown>',
    ...cards,
    "</div>",
    "<!-- prettier-ignore-end -->",
    '<div class="sowel-contracts" markdown>',
    ...FAMILIES.flatMap(({ id, name, types }) => [
      `## ${name[l]} { #${id} }`,
      ...types.map((type) => block(type, l)),
    ]),
    "</div>",
  ].join("\n\n");
}

describe("the reference page of the contracts", () => {
  it("shows every type once, under the name the interface gives it", () => {
    const shown = FAMILIES.flatMap((f) => f.types);
    expect([...shown].sort()).toEqual(Object.keys(EQUIPMENT_CONTRACTS).sort());
    expect(shown.filter((t) => !label(t, 0) || !label(t, 1))).toEqual([]);
  });

  it.each([
    ["contracts.md", 0],
    ["contracts.fr.md", 1],
  ] as const)("%s says what the table says", async (file, l) => {
    const page = new URL(`../../docs/technical/data-model/${file}`, import.meta.url);
    const text = readFileSync(page, "utf8");
    const open = "<!-- contracts: generated from src/shared/equipment-contracts.ts -->";
    const [from, to] = [text.indexOf(open) + open.length, text.indexOf("<!-- /contracts -->")];
    expect(to, `${open} in ${file}`).toBeGreaterThan(from);
    const next = `${text.slice(0, from)}\n\n${reference(l)}\n\n${text.slice(to)}`;
    const formatted = await format(next, { parser: "markdown" });
    if (process.env.UPDATE_DOCS) writeFileSync(page, formatted);
    else expect(text, "write it again with UPDATE_DOCS=1").toBe(formatted);
  });

  it("explains no role that is gone", () => {
    reference(0);
    expect(Object.keys(ROLES).filter((role) => !used.has(role))).toEqual([]);
  });
});
