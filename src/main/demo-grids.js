'use strict';
// The fields a demo race can have. `has` is what the player's car carries, `push` its push-to-pass seconds,
// `tires` the compounds when they are not one for the dry and one for the wet.
// The player is car 13, so the class with cars 12 to 14 is the player's.

const GT3_CARS = [
  'Porsche 911 GT3 R (992)', 'Ferrari 296 GT3', 'BMW M4 GT3 EVO', 'Mercedes-AMG GT3 2020', 'Lamborghini Huracan GT3 EVO',
  'McLaren 720S GT3 EVO', 'Audi R8 LMS EVO II GT3', 'Aston Martin Vantage GT3 EVO', 'Ford Mustang GT3',
  'Chevrolet Corvette Z06 GT3.R', 'Acura NSX GT3 EVO 22',
];
const LMP2 = { id: 101, name: 'LMP2', color: 0x33ceff, cars: ['Dallara P217'], pace: 0.9, count: 8 };
const GT3 = { id: 102, name: 'GT3', color: 0xffda59, pace: 1, count: 16, cars: GT3_CARS };
const one = (id, name, count, cars, more) => [{ id, name, color: 0xff5a4d, pace: 1, count, cars, ...more }];

const GRIDS = {
  gt3: { title: 'GT3 and LMP2', has: ['tc', 'abs'], classes: [LMP2, GT3] },
  gtp: {
    title: 'GTP, LMP2 and GT3', has: ['tc', 'battery'],
    classes: [
      {
        id: 100, name: 'GTP', color: 0xff5a4d, pace: 0.86, count: 15,
        cars: ['Cadillac V-Series.R GTP', 'BMW M Hybrid V8', 'Porsche 963 GTP', 'Acura ARX-06 GTP', 'Ferrari 499P', 'Aston Martin Valkyrie GTP'],
      },
      { ...LMP2, count: 4 }, { ...GT3, count: 9 },
    ],
  },
  sf23: { title: 'Super Formula', has: ['tc', 'abs'], classes: one(201, 'SF23', 20, ['Super Formula SF23 - Honda', 'Super Formula SF23 - Toyota'], { push: 200 }) },
  f1: { title: 'Formula 1', has: ['drs', 'battery'], tires: ['Soft', 'Medium', 'Hard', 'Wet'], classes: one(202, 'W13', 20, ['Mercedes-AMG W13 E Performance']) },
  indycar: { title: 'IndyCar', has: ['battery'], tires: ['Hard', 'Soft', 'Wet'], classes: one(203, 'IndyCar', 20, ['Dallara IR18'], { push: 200 }) },
  nascar: {
    title: 'NASCAR Cup', has: [], tires: ['Hard'],
    classes: one(204, 'Cup', 24, ['NASCAR Cup Series Next Gen Chevrolet Camaro ZL1', 'NASCAR Cup Series Next Gen Ford Mustang', 'NASCAR Cup Series Next Gen Toyota Camry']),
  },
  dirt: {
    title: 'Dirt and short track', has: [], tires: ['Hard'],
    classes: one(205, 'Mixed', 20, [
      'Dirt Sprint Car - 410', 'Dirt Midget', 'Dirt Late Model - Super', 'Dirt UMP Modified', 'Street Stock', 'Lucas Oil Off Road Pro 4 Truck',
      'FIA Cross Car', "Legends Ford '34 Coupe", 'Modified - SK', 'Skip Barber Formula 2000',
    ]),
  },
};

module.exports = { GRIDS };
