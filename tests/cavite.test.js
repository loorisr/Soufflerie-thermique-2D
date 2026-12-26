// Convection naturelle : comparaison aux valeurs de référence de De Vahl Davis (1983) (node --test).
const test = require('node:test');
const { FLUIDS } = require('../solver.js');
const { BOX, make, near } = require('./outils.js');

for (const [Ra, ref, n, steps] of [[1e4, 2.243, 40, 20000], [1e5, 4.519, 48, 24000], [1e6, 8.800, 60, 30000]]) {
  test(`cavité de De Vahl Davis, Ra = ${Ra.toExponential(0)}`, () => {
    const f = FLUIDS.air, a = f.nu / f.Pr, dT = 10, side = Math.cbrt(Ra * f.nu * a / (9.81 * f.beta * dT)), dx = side / n;
    const s = make({ L: side + 2 * dx, H: side, nx: n + 2, gravity: true, sides: BOX }, [
      { type: 'solid', x: 0, y: 0, w: dx, h: side, fixedT: true, T: 25 },
      { type: 'solid', x: side + dx, y: 0, w: dx, h: side, fixedT: true, T: 15 }]);
    s.run(steps);
    const conduction = a * f.rho * f.cp * dT;      // W pour une cavité carrée de profondeur 1 m
    near(s.walls[0].P / conduction, ref, 0.03, 'Nusselt paroi chaude');
    near(s.walls[1].P / conduction, -ref, 0.03, 'Nusselt paroi froide');
  });
}
