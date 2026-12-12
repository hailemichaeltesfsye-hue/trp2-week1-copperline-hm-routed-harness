from __future__ import annotations

import json
import os
import shlex
from pathlib import Path, PurePosixPath
from typing import Annotated, Any, Literal, override

from pydantic import Field

from harbor.agents.installed.pi import Pi, PiOptions
from harbor.agents.options import Cli
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext

_REPO_ROOT = Path(__file__).resolve().parent.parent
_LOCAL_EXTENSION_DIR = _REPO_ROOT / "extension"
_LOCAL_POLICY_PATH = _REPO_ROOT / "routing-policy.yaml"

_REMOTE_ROUTED_DIR = PurePosixPath("/tmp/harbor-pi-agent/routed-extension")
_REMOTE_ENTRYPOINT = _REMOTE_ROUTED_DIR / "routed-harness.ts"
_REMOTE_POLICY_PATH = _REMOTE_ROUTED_DIR / "routing-policy.yaml"

_EXTENSION_FILES = (
    "types.ts",
    "policy-loader.ts",
    "cache-estimator.ts",
    "engines.ts",
    "subtask-router.ts",
    "routed-harness.ts",
)
_PROVIDER_ENV_KEYS = (
    "GEMINI_API_KEY",
    "GROQ_API_KEY",
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "OPENROUTER_API_KEY",
)


def _read_dotenv(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key and val:
            values[key] = val
    return values


class RoutedPiOptions(PiOptions):
    """CLI and routing options for RoutedPi."""

    route_engine: Annotated[
        Literal["heuristic", "small-llm"] | None,
        Cli("--route-engine"),
    ] = Field(
        default="heuristic",
        description="Swappable routing engine (heuristic or small-llm).",
    )


class RoutedPi(Pi):
    """Harbor adapter running Pi with the Copperline HM two-level routing extension."""

    options_model = RoutedPiOptions
    options: RoutedPiOptions

    @staticmethod
    @override
    def name() -> str:
        return "routed-pi"

    @override
    async def install(self, environment: BaseEnvironment) -> None:
        check = await environment.exec(
            command="(. ~/.nvm/nvm.sh 2>/dev/null || true); command -v pi >/dev/null 2>&1 && pi --version",
        )
        if check.return_code == 0 and (check.stdout or "").strip():
            self.logger.info("Using pre-installed Pi: %s", check.stdout.strip())
            return
        await super().install(environment)

    async def _upload_routing_bundle(self, environment: BaseEnvironment) -> None:
        remote_dir = shlex.quote(_REMOTE_ROUTED_DIR.as_posix())
        await self.exec_as_agent(
            environment,
            command=f"mkdir -p {remote_dir} && chmod 700 {remote_dir}",
        )
        for filename in _EXTENSION_FILES:
            src = _LOCAL_EXTENSION_DIR / filename
            if not src.is_file():
                raise FileNotFoundError(f"Missing routed Pi extension file: {src}")
            await self._upload_config_text(
                environment,
                content=src.read_text(encoding="utf-8"),
                remote_path=(_REMOTE_ROUTED_DIR / filename).as_posix(),
                filename=filename,
            )

        if _LOCAL_POLICY_PATH.is_file():
            await self._upload_config_text(
                environment,
                content=_LOCAL_POLICY_PATH.read_text(encoding="utf-8"),
                remote_path=_REMOTE_POLICY_PATH.as_posix(),
                filename=_LOCAL_POLICY_PATH.name,
            )

    @override
    def build_cli_flags(self) -> str:
        flags = super().build_cli_flags()
        extra = [
            f"--extension {shlex.quote(_REMOTE_ENTRYPOINT.as_posix())}",
        ]
        if _LOCAL_POLICY_PATH.is_file():
            extra.append(f"--route-policy {shlex.quote(_REMOTE_POLICY_PATH.as_posix())}")
        combined = " ".join(part for part in (flags, *extra) if part)
        return combined

    @override
    async def run(
        self,
        instruction: str,
        environment: BaseEnvironment,
        context: AgentContext,
    ) -> None:
        await self._upload_routing_bundle(environment)

        trace_dir = (self.environment_logs_dir / "traces").as_posix()
        merged_extra = dict(getattr(self, "_extra_env", {}) or {})
        dotenv_vals = _read_dotenv(_REPO_ROOT / ".env")
        for key in _PROVIDER_ENV_KEYS:
            if key not in merged_extra:
                val = os.environ.get(key) or dotenv_vals.get(key)
                if val:
                    merged_extra[key] = val
        merged_extra.setdefault("ROUTED_PI_TRACE_DIR", trace_dir)
        if _LOCAL_POLICY_PATH.is_file():
            merged_extra.setdefault("ROUTED_PI_POLICY_PATH", _REMOTE_POLICY_PATH.as_posix())
        if self.options.route_engine:
            merged_extra.setdefault("ROUTED_PI_ENGINE", self.options.route_engine)
        self._extra_env = merged_extra

        await super().run(instruction, environment, context)

    @override
    async def exec_as_agent(
        self,
        environment: BaseEnvironment,
        *args: Any,
        **kwargs: Any,
    ) -> Any:
        extra = getattr(self, "_extra_env", None)
        if extra:
            existing = kwargs.get("env")
            kwargs["env"] = {**extra, **(dict(existing) if existing else {})}
        return await super().exec_as_agent(environment, *args, **kwargs)

    def _load_latest_cost_receipt(self) -> dict[str, Any] | None:
        traces_dir = self.logs_dir / "traces"
        if not traces_dir.is_dir():
            return None
        trace_files = sorted(
            traces_dir.glob("*.jsonl"),
            key=lambda p: (p.stat().st_mtime_ns, p.name),
            reverse=True,
        )
        for path in trace_files:
            latest_receipt: dict[str, Any] | None = None
            try:
                for line in path.read_text(encoding="utf-8").splitlines():
                    line = line.strip()
                    if not line:
                        continue
                    event = json.loads(line)
                    if isinstance(event, dict) and event.get("hook") == "cost_receipt":
                        latest_receipt = event
            except (OSError, json.JSONDecodeError):
                continue
            if latest_receipt is not None:
                return latest_receipt
        return None

    @override
    def populate_context_post_run(self, context: AgentContext) -> None:
        super().populate_context_post_run(context)
        receipt = self._load_latest_cost_receipt()
        if receipt is not None:
            metadata = dict(context.metadata or {})
            metadata["routed_pi_receipt"] = receipt
            context.metadata = metadata
            if context.cost_usd is None and isinstance(receipt.get("actualCostUsd"), (int, float)):
                context.cost_usd = float(receipt["actualCostUsd"])
