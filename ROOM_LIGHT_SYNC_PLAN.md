# Physical Room Light Sync — Feature Plan & Hardware Notes

> **Status:** Research & Architecture Planning (Paused here to continue later)
> **Last Updated:** 2026-12-01

---

## 1. Goal
Sync Island's live audio-reactive Cinema Mode (`LightRays` / 4-band spectrum / album color palette) and movie screen ambiance with physical room lights over local Wi-Fi — **with zero Python required** (pure Electron Main Process UDP sockets via Node.js `dgram`).

---

## 2. Why Not Hack Existing 220V Diwali Fairy Lights?
- **Safety:** Most cheap Indian 8-mode wall-plug Diwali strings carry unisolated **220V AC mains** directly inside the push-button controller box. Cutting/hacking them requires isolated optocouplers/relays or H-bridge drivers (because 2-wire 8-mode strings use anti-parallel LED polarity flipping) and takes **1–2 weeks** of hardware tinkering just for simple on/off blinking.
- **Alternative (Recommended):** 5V USB / Wi-Fi smart hardware takes **1–2 days** to integrate, is 100% safe, and delivers full RGB per-LED animations and <5ms latency.

---

## 3. Two Supported Hardware Tiers (For Both DIY Makers & Regular Users)

### Tier A: Zero-Tinkering Consumer Smart Bulbs (e.g., Philips WiZ)
- **Who it's for:** Friends or end-users who buy a ₹499–₹599 Wi-Fi bulb from Blinkit / Zepto / Amazon.
- **How it works:**
  - Enable **"Allow Local Communication"** in the WiZ mobile app.
  - Island sends JSON-RPC UDP packets directly to `<BULB_IP>:38899` using Node's built-in `dgram` module.
  - Example payload: `{ "method": "setPilot", "params": { "r": 180, "g": 40, "b": 255, "dimming": 85 } }`.
- **Visual Result:** Whole room bathes in the active track's album palette and pulses smoothly with bass/vocal energy.

### Tier B: True "Cinema Light Rays" Concert Rig (ESP32 + WS2812B + WLED)
- **Who it's for:** Full stage-ray experience matching Cinema Mode left/right flank flickers, kick-drum drops, and vocal spotlight.
- **Starter Test Hardware (~₹790 total):**
  1. **ESP32 Development Board (CP2102 Type-C):** ~₹440 (e.g., Robocraze / Robu.in / Amazon.in).
  2. **1-Meter WS2812B 5V Addressable LED Strip (60 LEDs/m):** ~₹350–₹400 (do **not** buy SP621E locked Bluetooth controllers or dumb 5050 strips).
  3. **Power:** Existing 5V USB phone charger/brick (common GND shared between strip, power brick, and ESP32; avoid driving long/bright strips directly through the ESP32 5V pin).
- **Firmware Setup (Zero C++/Python coding):**
  - Plug ESP32 via USB-C -> open Chrome -> `https://install.wled.me` -> flash WLED -> connect to home Wi-Fi.
  - Built-in bonuses: Native **Alexa** discovery, **Ambilight / Screen Border** mode for movies, and **mDNS** discovery (`wled.local`).
- **Real-Time Protocol:**
  - Island's Electron Main Process streams 60fps **UDP DDP / E1.31** packets over Wi-Fi (<5ms latency).
  - Outer LEDs map to sub-bass/kick drops + alternating high/mid micro-notes (left/right stereo flanks), while center LEDs stay smooth for lead vocals.

---

## 4. Planned Island Integration Architecture
1. **Electron Main Process (`electron/main.js` + preload IPC):**
   - Never open raw UDP sockets in the renderer; expose clean IPC handlers (`lights:discover`, `lights:send-frame`, `lights:toggle`) backed by `node:dgram`.
2. **Renderer Bridge (`src/components/AmbientLiquidMetaballs.jsx` / `LightRays.jsx`):**
   - Forward the throttled 4-band spectrum (`[bSub, bBass, bVocals, bHighs]`), beat/drop bursts, and active palette colors to Main Process only when Room Sync is enabled.
3. **Island Settings UI (`src/components/settings/AuraStudio.jsx` or Lighting Tab):**
   - Toggle: **Room Ambient Light Sync (ON / OFF)**
   - Device Type: **WLED Concert Strip (DDP)** / **Philips WiZ Bulb (UDP 38899)**
   - Target IP / Auto-discovery + Brightness cap slider + Movie Ambilight toggle.

---

## 5. Pending Audio Engine Work (From Earlier Session — Also On Hold)
Before pausing for drive cleanup and hardware research, we also designed (not yet coded) the non-hardcoded `LightRays.jsx` + `AmbientLiquidMetaballs.jsx` improvements:
- **Dual-layer bass energy** (raw sub-bass floor + relative onset) so gradual builds like *"One More Hour"* still punch hard at the drop.
- **Independent instrument headroom** (remove uniform global screen flash so bass flanks explode without blinding/swallowing mid/vocal movement).
- **Spatial left/right phase alternation** for rapid micro-notes (e.g., *"Ghungroo"* 3:32–3:44) while keeping center vocal rays steady.
