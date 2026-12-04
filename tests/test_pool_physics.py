import importlib.util
import os
import sys
import unittest
from pathlib import Path

# pull_api_data.py runs DB + file setup at import time.
# Test mode disables file I/O and uses an in-memory DB so the import is safe.
os.environ.setdefault('WAVE_POOL_TEST_MODE', '1')

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / 'src'))

import pool_physics  # noqa: E402

SPEC = importlib.util.spec_from_file_location(
    'pull_api_data', REPO_ROOT / 'scripts' / 'pull_api_data.py')
pull_api_data = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(pull_api_data)


# (T_pool, T_air, RH, wind m/s, solar MJ/m²/day, kwargs)
SCENARIOS = [
    (25.0, 30.0, 50.0, 3.0, 25.0, {}),
    (30.0, 35.0, 30.0, 0.5, 28.0, {'depth_m': 1.5}),
    (15.0, 5.0, 80.0, 8.0, 5.0, {'ground_temp_C': 12.0}),
    (20.0, 20.0, 100.0, 0.0, 0.0, {'include_ground': False}),
    (28.0, 22.0, 60.0, 4.0, 18.0, {'bottom_u_Wm2K': 0.6, 'dt_days': 0.5}),
]


class TestPoolPhysicsMatchesForecastModel(unittest.TestCase):
    """The climatology must use the same thermal model as the live forecast."""

    def test_step_matches_pull_api_data(self):
        for T_pool, T_air, RH, wind, solar, kw in SCENARIOS:
            with self.subTest(T_pool=T_pool, T_air=T_air, kw=kw):
                pkg_T, pkg_flux = pool_physics.pool_thermal_balance_step(
                    T_pool, T_air, RH, wind, solar, **kw)
                fc_T, fc_flux = pull_api_data.pool_thermal_balance_step(
                    T_pool, T_air, RH, wind, solar, **kw)
                self.assertAlmostEqual(pkg_T, fc_T, places=9)
                self.assertEqual(pkg_flux, fc_flux)

    def test_bottom_u_value_matches(self):
        for k_soil, depth in [(1.0, 2.0), (1.5, 2.0), (0.8, 3.5)]:
            self.assertAlmostEqual(
                pool_physics.bottom_u_value_Wm2K(k_soil, depth),
                # pull_api_data computes this inline in its per-pool loop
                1.0 / (pull_api_data.L_CONCRETE_M / pull_api_data.K_CONCRETE
                       + depth / k_soil),
                places=12)


class TestPoolPhysicsBehaviour(unittest.TestCase):

    def test_flux_components_sum_to_total(self):
        _, flux = pool_physics.pool_thermal_balance_step(25.0, 30.0, 50.0, 3.0, 25.0)
        parts = sum(flux[k] for k in (
            'Q_solar_Wm2', 'Q_lw_net_Wm2', 'Q_conv_Wm2', 'Q_evap_Wm2', 'Q_ground_Wm2'))
        self.assertAlmostEqual(parts, flux['Q_total_Wm2'], delta=0.05)

    def test_hot_sunny_day_warms_and_cold_night_cools(self):
        warm_T, _ = pool_physics.pool_thermal_balance_step(22.0, 33.0, 40.0, 1.0, 28.0)
        cold_T, _ = pool_physics.pool_thermal_balance_step(22.0, 2.0, 70.0, 6.0, 2.0)
        self.assertGreater(warm_T, 22.0)
        self.assertLess(cold_T, 22.0)

    def test_evaporation_never_heats_a_warmer_pool(self):
        _, flux = pool_physics.pool_thermal_balance_step(30.0, 20.0, 40.0, 5.0, 10.0)
        self.assertLessEqual(flux['Q_evap_Wm2'], 0.0)

    def test_no_ground_flux_when_disabled(self):
        _, flux = pool_physics.pool_thermal_balance_step(
            25.0, 25.0, 50.0, 2.0, 15.0, include_ground=False)
        self.assertEqual(flux['Q_ground_Wm2'], 0.0)

    def test_deeper_pool_changes_less(self):
        shallow, _ = pool_physics.pool_thermal_balance_step(
            22.0, 33.0, 40.0, 1.0, 28.0, depth_m=1.0)
        deep, _ = pool_physics.pool_thermal_balance_step(
            22.0, 33.0, 40.0, 1.0, 28.0, depth_m=3.0)
        self.assertGreater(abs(shallow - 22.0), abs(deep - 22.0))

    def test_bad_inputs_are_coerced(self):
        T, _ = pool_physics.pool_thermal_balance_step('25', None, 'n/a', -3.0, None)
        self.assertIsInstance(T, float)

    def test_unit_conversions(self):
        self.assertAlmostEqual(pool_physics.celsius_to_fahrenheit(100.0), 212.0)
        self.assertAlmostEqual(pool_physics.fahrenheit_to_celsius(32.0), 0.0)
        self.assertAlmostEqual(pool_physics.kmh_to_ms(36.0), 10.0, places=3)
        self.assertAlmostEqual(pool_physics.mph_to_ms(10.0), 4.4704, places=4)


if __name__ == '__main__':
    unittest.main()
