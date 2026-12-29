"""BLE-Scan fuer das Honor-KUMI: listet alle sichtbaren Geraete
(Nutzer-Wunsch 29.12.2026: eigenes Verbund-Protokoll statt NebulaRec-App)."""
import asyncio
import sys

from bleak import BleakScanner


async def main():
    sekunden = float(sys.argv[1]) if len(sys.argv) > 1 else 10.0
    geriete = await BleakScanner.discover(timeout=sekunden)
    if not geriete:
        print("KEINE Geraete gefunden — KUMIwecken (Taste druecken) und erneut scannen.")
        return
    for d in geriete:
        name = d.name if d.name else "(ohne Name)"
        rssi = getattr(d, "rssi", None)
        if rssi is None:
            meta = getattr(d, "metadata", None) or {}
            rssi = meta.get("rssi", "?")
        print(f"{name!r:45} {d.address} rssi={rssi}")


asyncio.run(main())