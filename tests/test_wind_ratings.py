"""Tests for the session wind ratings (Epic / Good / Fair / Poor) in pull_api_data."""
import importlib.util
import os
import sys
import unittest
from pathlib import Path

os.environ.setdefault('WAVE_POOL_TEST_MODE', '1')

REPO_ROOT = Path(__file__).resolve().parents[1]
MODULE_PATH = REPO_ROOT / 'scripts' / 'pull_api_data.py'

# Importing pull_api_data runs the (test-mode) pipeline, so reuse it if another test loaded it.
if 'pull_api_data' in sys.modules:
    pull_api_data = sys.modules['pull_api_data']
else:
    SPEC = importlib.util.spec_from_file_location('pull_api_data', MODULE_PATH)
    pull_api_data = importlib.util.module_from_spec(SPEC)
    sys.modules['pull_api_data'] = pull_api_data
    SPEC.loader.exec_module(pull_api_data)

calculate_wind_ratings = pull_api_data.calculate_wind_ratings
TIERS = ('Epic', 'Good', 'Fair', 'Poor')


def rate(direction, break_name, pool='Waco'):
    r = calculate_wind_ratings(direction, break_name, pool)
    return r['barrel_rating'], r['air_rating']


class TestWindRatingTiers(unittest.TestCase):
    """Waco: Rights barrel ideal 340°, air 85–145°; Lefts barrel ideal 210°, air 45–105°."""

    def test_known_directions(self):
        cases = {
            # wind_dir: {break: (barrel, air)}
            90:  {'Rights': ('Poor', 'Epic'), 'Lefts': ('Poor', 'Epic')},   # barrel 110° / 120° off
            45:  {'Rights': ('Fair', 'Good'), 'Lefts': ('Poor', 'Epic')},   # Rights barrel 65° off; air 40° out
            0:   {'Rights': ('Good', 'Fair'), 'Lefts': ('Poor', 'Good')},   # Rights barrel 20° off; air 85° out
            180: {'Rights': ('Poor', 'Good'), 'Lefts': ('Good', 'Fair')},   # Lefts barrel 30° off; air 75° out
            270: {'Rights': ('Fair', 'Poor'), 'Lefts': ('Good', 'Poor')},   # Rights barrel 70° off; air 125° out
        }
        for direction, expected in cases.items():
            for break_name, want in expected.items():
                with self.subTest(direction=direction, break_name=break_name):
                    self.assertEqual(rate(direction, break_name), want)

    def test_tier_boundaries(self):
        # Rights barrel ideal is 340°: Epic <= 15°, Good <= 60°, Fair <= 105°, Poor beyond.
        self.assertEqual(rate(355, 'Rights')[0], 'Epic')    # 15° off
        self.assertEqual(rate(40, 'Rights')[0], 'Good')     # 60° off
        self.assertEqual(rate(85, 'Rights')[0], 'Fair')     # 105° off
        self.assertEqual(rate(86, 'Rights')[0], 'Poor')     # 106° off
        # Rights air excellent range is 85–145°: Good <= 45° outside, Fair <= 90°, Poor beyond.
        self.assertEqual(rate(190, 'Rights')[1], 'Good')    # 45° outside
        self.assertEqual(rate(235, 'Rights')[1], 'Fair')    # 90° outside
        self.assertEqual(rate(236, 'Rights')[1], 'Poor')    # 91° outside

    def test_360_matches_0(self):
        for break_name in ('Rights', 'Lefts'):
            self.assertEqual(rate(360, break_name), rate(0, break_name))

    def test_every_configured_break_always_rated(self):
        for pool in pull_api_data._pool_registry:
            for break_name in pull_api_data.load_breaks_config(pool):
                for direction in range(0, 360, 5):
                    barrel, air = rate(direction, break_name, pool)
                    with self.subTest(pool=pool, break_name=break_name, direction=direction):
                        self.assertIn(barrel, TIERS)
                        if not pull_api_data.DISABLE_AIR_WIND_VALIDATION:
                            self.assertIn(air, TIERS)

    def test_unknown_break_has_no_rating(self):
        self.assertEqual(rate(90, 'Middles'), (None, None))


if __name__ == '__main__':
    unittest.main()
