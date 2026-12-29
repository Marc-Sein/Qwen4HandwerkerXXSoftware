"""BLE-Probe: verbindet sich zu jedem gefundenen Geraet, liest den
GATT-Device-Name und listet die Services — um das Honor-KUMI zu
identifizieren (Nutzer-Wunsch 29.12.2026)."""
import asyncio
import sys

from bleak import BleakClient

DEV_NAME_UUID = "00002a00-0000-1000-8000-00805f9b34fb"


async def probe(address: str) -> None:
    print(f"=== {address} ===")
    try:
        async with BleakClient(address, timeout=15.0) as client:
            try:
                name = await client.read_gatt_char(DEV_NAME_UUID)
                print(f"Device-Name: {name.decode('utf-8', 'replace')}")
            except Exception as exc:
                print(f"Device-Name:FEHLER {exc}")
            for service in client.services:
                print(f"Service {service.uuid} ({service.description})")
                for char in service.characteristics:
                    props = ",".join(char.properties)
                    print(f"    Char {char.uuid} [{props}]")
    except Exception as exc:
        print(f"Verbindung FEHLER: {exc}")


async def main():
    addresses = sys.argv[1:] or ["D0:D0:03:1B:1D:29", "C0:23:8D:63:FF:77"]
    for address in addresses:
        await probe(address)


asyncio.run(main())