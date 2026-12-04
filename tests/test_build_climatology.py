import importlib.util
import json
import math
import os
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parents[1]

# build_climatology.py creates <base>/data at import time and reads the
# baseline years from the environment, so point both at test values first.
_TMP = tempfile.TemporaryDirectory()
os.environ['WAVE_POOL_BASE_OUTPUT_DIR'] = _TMP.name
os.environ['WAVE_POOL_CLIMATOLOGY_START'] = '2019'
os.environ['WAVE_POOL_CLIMATOLOGY_END'] = '2020'

SPEC = importlib.util.spec_from_file_location(
    'build_climatology', REPO_ROOT / 'scripts' / 'build_climatology.py')
bc = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(bc)


def synthetic_daily(start, end):
    """Seasonal synthetic ERA5-like daily record (Northern Hemisphere)."""
    d, rows = start, []
    while d <= end:
        rows.append(d)
        d += timedelta(days=1)
    season = [math.cos(2 * math.pi * (r.timetuple().tm_yday - 200) / 365.25) for r in rows]
    mean = [20 + 10 * s for s in season]
    return {
        'time': [r.isoformat() for r in rows],
        'temperature_2m_mean': mean,
        'temperature_2m_max': [m + 6 for m in mean],
        'temperature_2m_min': [m - 6 for m in mean],
        'relative_humidity_2m_mean': [60.0] * len(rows),
        'wind_speed_10m_mean': [12.0] * len(rows),
        'wind_gusts_10m_max': [None if i % 50 == 0 else 30.0 for i in range(len(rows))],
        'wind_direction_10m_dominant': [180.0] * len(rows),
        'shortwave_radiation_sum': [18 + 8 * s for s in season],
        'sunshine_duration': [36000.0] * len(rows),
        'cloud_cover_mean': [30.0] * len(rows),
    }


class TestStatsHelpers(unittest.TestCase):

    def test_percentile_interpolates(self):
        vals = [0.0, 10.0, 20.0, 30.0, 40.0]
        self.assertEqual(bc.percentile(vals, 0), 0.0)
        self.assertEqual(bc.percentile(vals, 50), 20.0)
        self.assertEqual(bc.percentile(vals, 100), 40.0)
        self.assertAlmostEqual(bc.percentile(vals, 10), 4.0)

    def test_percentile_edge_cases(self):
        self.assertIsNone(bc.percentile([], 50))
        self.assertEqual(bc.percentile([7.0], 90), 7.0)

    def test_band_ignores_none_and_is_ordered(self):
        b = bc.band([None, 5.0, 1.0, 3.0, None, 2.0, 4.0])
        self.assertEqual(b['n'], 5)
        self.assertEqual(b['p50'], 3.0)
        self.assertEqual(b['mean'], 3.0)
        self.assertLessEqual(b['p10'], b['p50'])
        self.assertLessEqual(b['p50'], b['p90'])

    def test_band_empty(self):
        self.assertIsNone(bc.band([]))
        self.assertIsNone(bc.band([None, None]))

    def test_dominant_direction_bins(self):
        self.assertEqual(bc.dominant_direction([350, 5, 10, 90]), 'N')
        self.assertEqual(bc.dominant_direction([225, 230, 200]), 'SW')
        self.assertEqual(bc.dominant_direction([-90, 270]), 'W')
        self.assertIsNone(bc.dominant_direction([]))

    def test_calendar_has_leap_day(self):
        self.assertEqual(bc.DOY_COUNT, 366)
        self.assertIn((2, 29), bc.DOY_INDEX)


class TestBuildPoolClimatology(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        daily = synthetic_daily(date(2019, 1, 1), date(2020, 12, 31))
        cape = {t: (1500.0 if t[5:7] in ('06', '07') else 100.0) for t in daily['time']}
        cfg = json.loads((REPO_ROOT / 'scripts' / 'pools_config.json').read_text())
        cls.pool_name = next(iter(cfg))
        with mock.patch.object(bc, 'fetch_daily_history', return_value=daily) as fh, \
                mock.patch.object(bc, 'fetch_daily_max_cape', return_value=cape):
            cls.result = bc.build_pool_climatology(cls.pool_name, cfg[cls.pool_name])
            cls.fetch_args = fh.call_args

    def test_requests_configured_baseline(self):
        args = self.fetch_args.args
        self.assertEqual(args[2:], ('2019-01-01', '2020-12-31'))

    def test_output_shape(self):
        r = self.result
        self.assertEqual(r['pool'], self.pool_name)
        self.assertEqual(len(r['days']), 366)
        self.assertEqual(r['days'][0]['label'], '2000-01-01')
        self.assertEqual(r['days'][59]['label'], '2000-02-29')
        json.dumps(r)  # must be serialisable as written by main()

    def test_every_day_has_bands(self):
        for day in self.result['days']:
            for key in ('pool_temp_F', 'air_temp_F', 'wind_speed_mph', 'sunshine_hours'):
                b = day[key]
                self.assertIsNotNone(b, f"{day['label']} {key}")
                self.assertLessEqual(b['p10'], b['p50'])
                self.assertLessEqual(b['p50'], b['p90'])

    def test_smoothing_window_pools_neighbouring_days(self):
        # 2 years × (2·window + 1) days; Feb 29 only exists once, so allow 1 less.
        expected = 2 * (2 * bc.SMOOTHING_WINDOW_DAYS + 1)
        n = self.result['days'][180]['air_temp_F']['n']
        self.assertIn(n, (expected - 1, expected))

    def test_summer_warmer_than_winter(self):
        days = self.result['days']
        jul = days[bc.DOY_INDEX[(7, 15)]]
        jan = days[bc.DOY_INDEX[(1, 15)]]
        self.assertGreater(jul['pool_temp_F']['p50'], jan['pool_temp_F']['p50'])
        self.assertGreater(jul['air_temp_F']['p50'], jan['air_temp_F']['p50'])

    def test_wind_direction_and_lightning(self):
        days = self.result['days']
        self.assertEqual(days[0]['wind_dir_dominant'], 'S')
        self.assertEqual(days[bc.DOY_INDEX[(7, 1)]]['lightning_potential_pct'], 100.0)
        self.assertEqual(days[bc.DOY_INDEX[(1, 15)]]['lightning_potential_pct'], 0.0)

    def test_pool_temps_are_plausible(self):
        for day in self.result['days']:
            b = day['pool_temp_F']
            self.assertGreater(b['p10'], 32.0)
            self.assertLess(b['p90'], 110.0)


if __name__ == '__main__':
    unittest.main()
