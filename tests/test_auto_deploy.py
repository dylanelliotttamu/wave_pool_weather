"""Tests for scripts/auto_deploy_dev.sh and the deploy cron files.

The production server deploys origin/dev into /var/www/html and a staging
checkout deploys origin/staging into /var/www/staging with the same script.
These tests pin the production defaults, check that staging settings are
honored, and run one real deploy against throwaway git repos.
"""

import os
import shlex
import shutil
import subprocess
import tempfile
import textwrap
import unittest
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[1]
DEPLOY_SCRIPT = REPO_ROOT / "scripts" / "auto_deploy_dev.sh"
PROD_CRON = REPO_ROOT / "cronjobs" / "ec2-auto-deploy.cron"
STAGING_CRON = REPO_ROOT / "cronjobs" / "ec2-staging-deploy.cron"
WORKFLOWS = REPO_ROOT / ".github" / "workflows"

DEPLOY_ENV_VARS = ("REPO_DIR", "BRANCH", "LOG_FILE", "LOCK_FILE", "WAVE_POOL_BASE_OUTPUT_DIR")
BASH = shutil.which("bash")
GIT = shutil.which("git")


def clean_env(**overrides):
    env = {key: value for key, value in os.environ.items() if key not in DEPLOY_ENV_VARS}
    env.update(overrides)
    return env


def run_deploy(*args, env=None):
    return subprocess.run(
        [BASH, str(DEPLOY_SCRIPT), *args],
        env=env if env is not None else clean_env(),
        capture_output=True,
        text=True,
        timeout=60,
    )


def print_config(*args, env=None):
    result = run_deploy("--print-config", *args, env=env)
    if result.returncode != 0:
        raise AssertionError(f"--print-config failed: {result.stderr}")
    return dict(line.split("=", 1) for line in result.stdout.splitlines() if "=" in line)


def cron_lines(path):
    return [
        line.strip()
        for line in path.read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.strip().startswith("#")
    ]


@unittest.skipIf(BASH is None, "bash is required")
class TestDeployConfig(unittest.TestCase):
    def test_defaults_match_production(self):
        self.assertEqual(
            print_config(),
            {
                "REPO_DIR": "/var/www/html",
                "BRANCH": "dev",
                "LOG_FILE": "/var/log/wavepool-auto-deploy.log",
                "LOCK_FILE": "/tmp/wavepool-auto-deploy.lock",
                "WAVE_POOL_BASE_OUTPUT_DIR": "/var/www/html",
            },
        )

    def test_env_vars_override_defaults(self):
        env = clean_env(
            REPO_DIR="/var/www/staging",
            BRANCH="staging",
            LOG_FILE="/var/log/staging.log",
            LOCK_FILE="/tmp/staging.lock",
        )
        config = print_config(env=env)
        self.assertEqual(config["REPO_DIR"], "/var/www/staging")
        self.assertEqual(config["BRANCH"], "staging")
        self.assertEqual(config["LOG_FILE"], "/var/log/staging.log")
        self.assertEqual(config["LOCK_FILE"], "/tmp/staging.lock")

    def test_flags_override_env_vars(self):
        env = clean_env(BRANCH="from-env")
        config = print_config("--branch", "from-flag", env=env)
        self.assertEqual(config["BRANCH"], "from-flag")

    def test_output_dir_follows_repo_dir(self):
        config = print_config("--repo-dir", "/var/www/staging")
        self.assertEqual(config["WAVE_POOL_BASE_OUTPUT_DIR"], "/var/www/staging")

    def test_explicit_output_dir_is_kept(self):
        config = print_config("--repo-dir", "/var/www/staging", "--base-output-dir", "/srv/staging-data")
        self.assertEqual(config["WAVE_POOL_BASE_OUTPUT_DIR"], "/srv/staging-data")

    def test_refuses_non_production_checkout_writing_production_data(self):
        for output_dir in ("/var/www/html", "/var/www/html/"):
            with self.subTest(output_dir=output_dir):
                result = run_deploy(
                    "--print-config", "--repo-dir", "/var/www/staging", "--base-output-dir", output_dir
                )
                self.assertEqual(result.returncode, 2)
                self.assertIn("Refusing", result.stderr)

    def test_unknown_argument_fails(self):
        result = run_deploy("--bogus")
        self.assertEqual(result.returncode, 2)
        self.assertIn("Unknown argument", result.stderr)


class TestCronFiles(unittest.TestCase):
    def test_production_cron_is_unchanged(self):
        self.assertEqual(cron_lines(PROD_CRON), ["0 * * * * /var/www/html/scripts/auto_deploy_dev.sh"])

    def test_staging_cron_is_isolated_from_production(self):
        lines = cron_lines(STAGING_CRON)
        self.assertEqual(len(lines), 1)
        fields = shlex.split(lines[0])
        schedule, command = fields[:5], fields[5:]
        self.assertEqual(len(schedule), 5)
        self.assertNotEqual(schedule[0], "0", "staging should not start at the same minute as production")
        self.assertEqual(command[0], "/var/www/staging/scripts/auto_deploy_dev.sh")

        args = dict(zip(command[1::2], command[2::2]))
        self.assertEqual(args.get("--repo-dir"), "/var/www/staging")
        self.assertEqual(args.get("--branch"), "staging")
        self.assertEqual(args.get("--base-output-dir"), "/var/www/staging")
        self.assertNotEqual(args.get("--log-file"), "/var/log/wavepool-auto-deploy.log")
        self.assertNotEqual(args.get("--lock-file"), "/tmp/wavepool-auto-deploy.lock")
        self.assertTrue(args.get("--log-file"))
        self.assertTrue(args.get("--lock-file"))

    @unittest.skipIf(BASH is None, "bash is required")
    def test_staging_cron_args_are_accepted_by_script(self):
        command = shlex.split(cron_lines(STAGING_CRON)[0])[6:]
        config = print_config(*command)
        self.assertEqual(config["REPO_DIR"], "/var/www/staging")
        self.assertEqual(config["WAVE_POOL_BASE_OUTPUT_DIR"], "/var/www/staging")


class TestWorkflowTriggers(unittest.TestCase):
    @staticmethod
    def trigger_block(workflow, event):
        """Return the lines under `on: <event>:` without needing PyYAML."""
        lines = (WORKFLOWS / workflow).read_text(encoding="utf-8").splitlines()
        start = lines.index(f"  {event}:")
        block = []
        for line in lines[start + 1:]:
            if line and not line.startswith("    "):
                break
            block.append(line.strip())
        return block

    def test_ci_runs_for_staging(self):
        for event in ("push", "pull_request"):
            with self.subTest(event=event):
                block = self.trigger_block("ci.yml", event)
                for branch in ("staging", "dev", "main"):
                    self.assertIn(f"- {branch}", block)

    def test_smoke_test_runs_on_prs_to_dev(self):
        self.assertIn("- dev", self.trigger_block("smoke-test.yml", "pull_request"))


@unittest.skipIf(BASH is None or GIT is None, "bash and git are required")
class TestDeployEndToEnd(unittest.TestCase):
    """Deploy a fake staging branch into a temp checkout."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.git_env = clean_env(
            GIT_AUTHOR_NAME="test",
            GIT_AUTHOR_EMAIL="test@example.invalid",
            GIT_COMMITTER_NAME="test",
            GIT_COMMITTER_EMAIL="test@example.invalid",
            GIT_CONFIG_GLOBAL=os.devnull,
            GIT_CONFIG_NOSYSTEM="1",
        )
        self.bin_dir = self.tmp / "bin"
        self.bin_dir.mkdir()
        if shutil.which("flock") is None:
            # macOS has no flock; a stub keeps the rest of the script testable.
            stub = self.bin_dir / "flock"
            stub.write_text("#!/bin/sh\nexit 0\n")
            stub.chmod(0o755)
        self.git_env["PATH"] = f"{self.bin_dir}{os.pathsep}{self.git_env.get('PATH', '')}"

    def git(self, cwd, *args):
        return subprocess.run(
            [GIT, *args], cwd=cwd, env=self.git_env, check=True, capture_output=True, text=True
        ).stdout.strip()

    def commit_file(self, repo, name, content, message):
        path = Path(repo) / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
        self.git(repo, "add", name)
        self.git(repo, "commit", "-q", "-m", message)

    def test_deploys_staging_branch_with_its_own_output_dir(self):
        origin = self.tmp / "origin.git"
        author = self.tmp / "author"
        staging = self.tmp / "www" / "staging"
        log_file = self.tmp / "logs" / "staging.log"
        lock_file = self.tmp / "staging.lock"

        self.git(self.tmp, "init", "-q", "--bare", str(origin))
        self.git(self.tmp, "init", "-q", str(author))
        self.git(author, "checkout", "-q", "-b", "staging")
        # Stand-in for pull_api_data.py: records which output dir it was given.
        stub = textwrap.dedent(
            """\
            import os
            base = os.environ["WAVE_POOL_BASE_OUTPUT_DIR"]
            os.makedirs(os.path.join(base, "data"), exist_ok=True)
            with open(os.path.join(base, "data", "stub_output_dir.txt"), "w") as fh:
                fh.write(base)
            """
        )
        self.commit_file(author, "scripts/pull_api_data.py", stub, "stub pipeline")
        self.git(author, "remote", "add", "origin", str(origin))
        self.git(author, "push", "-q", "origin", "staging")

        self.git(self.tmp, "clone", "-q", "--branch", "staging", str(origin), str(staging))
        self.commit_file(author, "index.html", "<p>new</p>\n", "new feature")
        self.git(author, "push", "-q", "origin", "staging")
        new_sha = self.git(author, "rev-parse", "HEAD")

        env = dict(self.git_env, REPO_DIR=str(staging), BRANCH="staging")
        result = run_deploy("--log-file", str(log_file), "--lock-file", str(lock_file), env=env)
        log = log_file.read_text() if log_file.exists() else ""
        self.assertEqual(result.returncode, 0, msg=f"stderr={result.stderr}\nlog={log}")

        self.assertEqual(self.git(staging, "rev-parse", "HEAD"), new_sha)
        self.assertTrue((staging / "data" / "last_deploy.txt").read_text().strip())
        self.assertEqual((staging / "data" / "stub_output_dir.txt").read_text(), str(staging))
        self.assertIn("Forecast data refreshed successfully", log)

        # A second run with nothing new is a no-op.
        result = run_deploy("--log-file", str(log_file), "--lock-file", str(lock_file), env=env)
        self.assertEqual(result.returncode, 0, msg=result.stderr)
        self.assertIn("No new commits", log_file.read_text())


if __name__ == "__main__":
    unittest.main()
