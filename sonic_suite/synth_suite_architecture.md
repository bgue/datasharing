# Browser Synth Ecosystem: Distributed & Asynchronous Interoperability Architecture

## 1. Retrospective: What We Have Learned Across 14 Instruments

Building the first fourteen single-file browser instruments—**TR-808 Workstation (#01)**, **Air-Chord (#02)**, **OmniNote Studio (#03)**, **SONIC CLAY v2 (#04)**, **Euclid's Compass (#05)**, **Lipstick & Tape (#06)**, **Shortwave Heterodyne (#07)**, **Cellular Groovebox (#08)**, **Pendulum Phase Loom (#09)**, **Ratchet & Escapement (#10)**, **Pedal Steel Prism (#11)**, **Bow & Rosin (#12)**, **Wind Harp & Canyon (#13)**, and **Tape Orchard (#14)**—established five foundational engineering patterns:

| Dimension | Early Failure Mode / Friction | Validated Engineering Pattern |
| :--- | :--- | :--- |
| **1. Harmonic Consonance & Tunings** | Equal-tempered chromatic or arbitrary frequency mappings make continuous spatial/geometric synths sound dissonant and fatiguing. | **Root + Stacked-Fifths & Modal Ratio Tables**: Anchoring drones and arpeggiators in open fifths (`1 : 1.5 : 2 : 2.25`) and explicit modal/just-intonation ratio arrays (`Ionian Fifths`, `Lydian`, `Mixolydian`, `Dorian`, `Just`) guarantees musicality regardless of gesture chaos. |
| **2. Gesture-to-DSP Coupling** | Linear 1-to-1 mappings or subtle 5–10% parameter nudges feel disconnected—the user moves a 3D mesh or hand and hears almost no change. | **Multi-Parameter Macro Curves**: A single physical gesture (e.g., radial extrusion in **SONIC CLAY v2** or Venturi canyon narrowing in **Wind Harp & Canyon**) simultaneously drives filter cutoff sweeps, wavefolder saturation, and upper-partial gain staging, reinforced by live telemetry meters. |
| **3. Tactile Physics & Hysteresis** | Purely continuous cursor/hand proximity feels weightless and lacks physical resistance or pluck transients. | **Three-Phase Hysteresis (Repel → Sticky Latch → Velocity Snap)**: Modeling non-linear contact states—magnetic repulsion outside contact, viscoelastic spring tethers while latched, and a breakaway velocity threshold (`v > v_break`) that fires an acoustic transient—turns a flat screen or webcam into a physical object. |
| **4. Bilateral & Spatial Excitation** | Treating a 2D/3D canvas as homogeneous wastes spatial intuition. | **Hemispheric Role Split**: Splitting left (`x < 0`) vs. right (`x > 0`) excitation into distinct timbral roles (warm baritone/fifth low-pass gate plucks on the left vs. `+1/+2` octave harmonic bell chimes on the right) gives the player immediate two-handed orchestration. |
| **5. Distributed Async Interop** | Exporting raw, synth-specific state makes patches useless when opened in a different synth across devices or collaborators. | **Semantic Macro & Event Envelope + Multi-Synth Lineage**: Every synth dual-encodes its state into **4 universal semantic dimensions** (`energy`, `tension`, `register`, `balance`), an 8-step `morphTimeline`, and an additive `nativeEngines[synthId]` map. |

## 2. Deployed `SynthAsyncInterop` v2 Dock (Active in All Synths)

Every standalone HTML synth in the suite now embeds the unified **`#synthInteropDock`** footer and runtime engine with five zero-config capabilities:

1. **Multi-Hop Lineage Tracking (`#interopLineageBadge`)**:
   - Displays the active instrument ID and the full upstream collaboration chain (e.g., `Euclid's Compass #05 · Lineage: sonic-clay-v2 → pendulum-phase-loom → euclids-compass`).
2. **Universal `.synth.json` v2 Import, Export & Full-Window Drag-and-Drop**:
   - Dropping any `.synth.json` file anywhere onto a synth window—or using **⬇ Export .synth.json v2** / **⬆ Import / Drop Patch**—hydrates `musicalContext` (`rootHz`, `mode`, `bpm`), maps `universalMacros` (`energy`, `tension`, `register`, `balance`) onto the host instrument's controls, and preserves every prior synth's lossless `nativeEngines[synthId]` snapshot.
3. **One-Click Base64 URL-Hash Sharing (`🔗 Copy Share URL`)**:
   - Compresses the entire `.synth.json` v2 envelope into `#patch=<base64>` on `window.location.hash` and copies the link to the clipboard. Opening or pasting that URL immediately restores the multi-synth state.
4. **Ghost Performer Async Overdubbing (`👻 Ghost Overdub`)**:
   - Plays back the patch's 8-step `morphTimeline` in the background, sweeping the host synth's macro controls automatically while you play live on top.
5. **Live Room Bus (`🌐 Room Sync` + `synth_collab_relay.py`)**:
   - Synchronizes open synths tuned to the same Room ID (default `studio-alpha`) immediately via `BroadcastChannel('sonic_suite_collab_bus')` and `localStorage`, and pairs with the standalone FastAPI WebSocket + SQLite relay server (`synth_collab_relay.py`) for distributed cross-network sessions.

## 3. Complete 14-Synth Suite Catalog & Semantic Mapping

| # | File / Synth Name | Category | `energy` (0..1) Mapping | `tension` (0..1) Mapping | `register` (0.5..2.0) Mapping | `balance` (-1..+1) Mapping |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **04** | `sonic_clay_v2_synth.html` | 3D Sculpt / Drone | Radial extrusion & LPF cutoff | Vertex spikiness & FM index | Polar Y-stretch & octave shimmer | Left/Right X-mass pan |
| **05** | `euclids_compass_synth.html` | Geometric Rhythm | Active polygon pulse ratio (`K/N`) | Geometric FM depth | Ring angular speed multiplier | Ring phase rotation offset |
| **06** | `lipstick_and_tape_synth.html` | Baritone Waveguide | String damping cutoff & sustain | Lipstick twang & tube overdrive | Tape delay time & fret register | Tape capstan warp ratio |
| **07** | `shortwave_heterodyne_synth.html` | Tabletop Radio | Carrier tune & lock strength | BFO offset & AM static floor | Formant vowel morph (`A–E–I–O–U`) | Ionosphere drift LFO |
| **08** | `cellular_groovebox_synth.html` | Automaton Acid | 303 cutoff & living cell density | 303 resonance (`Q`) | Acid envelope decay & evolution | Stereo delay & grid balance |
| **09** | `pendulum_phase_loom_synth.html` | Coupled Rhythm | Bob angular momentum & swing arc | Inter-bob spring coupling `K` | Pendulum rod length ratio | Angular phase offset |
| **10** | `ratchet_escapement_synth.html` | Clockwork Rhythm | Active gear tooth density | Pawl filter bite & resonance | Gear train RPM / BPM | Escapement swing friction |
| **11** | `pedal_steel_prism_synth.html` | Solo Glissando | Volume swell pedal level | Active pedal/knee-lever bends | Glass tone-bar fret position | Bar vibrato & glide time |
| **12** | `bow_and_rosin_synth.html` | Bowed Soloist | Horsehair bow stroke velocity | Rosin friction grit & pressure | Left-hand flageolet harmonic node | Bow contact position |
| **13** | `wind_harp_canyon_synth.html` | Ambient Aeolian | Base thermal wind velocity | Vortex shedding turbulence | Canyon Venturi wall narrowing | Gorge echo reflection mix |
| **14** | `tape_orchard_synth.html` | Ambient Loom | Auto-bloom note injection density | Tape wow/flutter & oxide age | Capstan speed ratio (`0.5x–1.6x`) | Frippertronics loop feedback |
