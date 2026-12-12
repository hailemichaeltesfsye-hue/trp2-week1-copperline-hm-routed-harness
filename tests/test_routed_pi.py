import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

os.environ.setdefault("LITELLM_LOCAL_MODEL_COST_MAP", "True")

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from harbor.models.agent.context import AgentContext
from adapter.routed_pi import RoutedPi, _read_dotenv


class RoutedPiAdapterTests(unittest.TestCase):
    def test_dotenv_reader(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            env_file = Path(tmp) / ".env"
            env_file.write_text("# comment\nGEMINI_API_KEY=g123\nGROQ_API_KEY='q456'\n", encoding="utf-8")
            parsed = _read_dotenv(env_file)
            self.assertEqual(parsed, {"GEMINI_API_KEY": "g123", "GROQ_API_KEY": "q456"})

    def test_name_and_cli_flags(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            agent = RoutedPi(
                logs_dir=Path(tmp),
                model_name="google/gemini-3.5-flash-lite",
                route_engine="small-llm",
            )
            self.assertEqual(agent.name(), "routed-pi")
            flags = agent.build_cli_flags()
            self.assertIn("--route-engine small-llm", flags)
            self.assertIn("--extension /tmp/harbor-pi-agent/routed-extension/routed-harness.ts", flags)
            self.assertIn("--route-policy /tmp/harbor-pi-agent/routed-extension/routing-policy.yaml", flags)

    def test_populate_context_loads_cost_receipt(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            logs_dir = Path(tmp)
            traces_dir = logs_dir / "traces"
            traces_dir.mkdir(parents=True)
            receipt = {
                "ts": "2026-12-09T12:00:00Z",
                "sessionId": "sess-1",
                "hook": "cost_receipt",
                "engine": "heuristic",
                "turns": 4,
                "actualCostUsd": 0.0012,
                "configACostUsd": 0.0028,
                "savingsUsd": 0.0016,
                "savingsPct": 57.14,
            }
            (traces_dir / "sess-1.jsonl").write_text(
                json.dumps({"hook": "session_start"}) + "\n" + json.dumps(receipt) + "\n",
                encoding="utf-8",
            )
            agent = RoutedPi(logs_dir=logs_dir, model_name="google/gemini-3.5-flash-lite")
            ctx = AgentContext()
            agent.populate_context_post_run(ctx)
            self.assertIsNotNone(ctx.metadata)
            self.assertEqual(ctx.metadata["routed_pi_receipt"]["savingsPct"], 57.14)
            self.assertAlmostEqual(ctx.cost_usd or 0.0, 0.0012, places=6)

    def test_exec_as_agent_forwards_extra_env(self) -> None:
        import asyncio
        from unittest.mock import AsyncMock, patch

        with tempfile.TemporaryDirectory() as tmp:
            agent = RoutedPi(logs_dir=Path(tmp), model_name="google/gemini-4-hydrogen")
            agent._extra_env = {
                "GEMINI_API_KEY": "g-test",
                "OPENROUTER_API_KEY": "or-test",
                "ROUTED_PI_TRACE_DIR": "/logs/agent/traces",
            }
            fake_env = object()
            with patch(
                "harbor.agents.installed.pi.Pi.exec_as_agent",
                new=AsyncMock(return_value="ok"),
            ) as mock_super:
                asyncio.run(agent.exec_as_agent(fake_env, command="pi --print", env={"FOO": "bar"}))
                mock_super.assert_awaited_once()
                passed_env = mock_super.call_args.kwargs["env"]
                self.assertEqual(passed_env["GEMINI_API_KEY"], "g-test")
                self.assertEqual(passed_env["OPENROUTER_API_KEY"], "or-test")
                self.assertEqual(passed_env["ROUTED_PI_TRACE_DIR"], "/logs/agent/traces")
                self.assertEqual(passed_env["FOO"], "bar")


if __name__ == "__main__":
    unittest.main()
