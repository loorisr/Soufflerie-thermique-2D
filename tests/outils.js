// Outils communs aux tests du solveur.
const assert = require('node:assert/strict');
const { Solver } = require('../solver.js');

const BOX = { gauche: 'paroi', droite: 'paroi', bas: 'paroi', haut: 'paroi' };
const DUCT = { gauche: 'ouvert', droite: 'ouvert', bas: 'paroi', haut: 'paroi' };
const base = { fluid: 'air', Tamb: 20, gravity: false, depth: 1 };
const make = (cfg, comps) => new Solver({ ...base, ...cfg }, comps.map((c, i) => ({ id: i + 1, name: 'c' + i, ...c })));
const near = (v, ref, tol, what) => assert.ok(Math.abs(v - ref) <= tol * Math.abs(ref), `${what} : ${v} au lieu de ${ref} (± ${tol * 100} %)`);

module.exports = { BOX, DUCT, make, near };
