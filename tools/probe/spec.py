"""Writes spec.json, GoPro's own specification of statuses and settings: pip install open-gopro==0.22.0; python spec.py"""
import inspect
import json
import re
from pathlib import Path

from open_gopro.api import ble_settings, ble_statuses
from open_gopro.models import constants
from open_gopro.models.constants import SettingId, StatusId, settings, statuses

SIZE = {"Flag": 1, "Int8ub": 1, "Int16ub": 2, "Int32ub": 4, "Int64ub": 8}


def rule(kind: str) -> dict:
    """Length in bytes and allowed values; neither where the package has its own format."""
    kind = kind.split(".")[-1]
    if kind in SIZE:
        return {"size": SIZE[kind], **({"values": [0, 1]} if kind == "Flag" else {})}
    enum = next((getattr(m, kind) for m in (statuses, settings, constants) if hasattr(m, kind)), None)
    return {"size": 1, "values": [int(v) for v in enum]} if enum else {}


def read(module, name: str, ids) -> dict:
    found = re.findall(name + r"\.(\w+),\s*([\w.]+)", inspect.getsource(module))
    return {int(ids[n]): {"name": n, **rule(kind)} for n, kind in found}


# GoPro's documentation gives these two as 64-bit numbers; the package treats every setting as one byte.
# https://gopro.github.io/OpenGoPro/ble/features/settings.html
WIDE = {30: 8, 32: 8}

spec = {"source": "open_gopro 0.22.0", "statuses": read(ble_statuses, "StatusId", StatusId), "settings": read(ble_settings, "SettingId", SettingId)}
for i, size in WIDE.items():
    spec["settings"][i]["size"] = size
Path(__file__).with_name("spec.json").write_text(json.dumps(spec, separators=(",", ":")).replace('},"', '},\n"') + "\n")
