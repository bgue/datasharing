# Roadmap: next synths

Not built yet, unless it says so. Names are placeholders.

## What makes something an instrument here

- One sound. No band, no beat underneath, no notes that play themselves.
- Each movement does one thing, and it always does the same thing.
- You can play it badly. It gets better with practice.
- It records to a tape like the others.

## Simple instruments, played with the phone's sensors

### 1. Long Drone
Built. `sonic-tilt.js` reads how the phone is held and moved, for all three.

### 2. Singing Bowl
Built.

### 3. Compass Bells
Built.

## Bigger ones

### 4. Two Phones
Two phones side by side, sharing one room. A ball goes back and forth, and each phone plays its own side.

- One phone shows a QR code and the other scans it. That joins them.
- Tap to hit the ball when it arrives. Where you hit it picks the note, and how early or late you are changes the speed.
- Miss it and the last note echoes from phone to phone, quieter each time, until somebody serves.
- Drawn in lines, like the Windpipe screen. The ball leaves one screen and comes in on the other.
- Needs a small message relay on our server. The ball takes at least half a second to cross, so the message arrives before the ball does.
- To test first: how closely two real phones can agree on the time.

### 5. Wave Bench
Built. Still to do:

- Tapes on pads play live but don't go onto a new tape when you record. For that, the tape on the pad would have to be packed inside the new one.

### 6. Keys and Steps
A normal piano keyboard with a step sequencer.

- Two octaves, black and white keys, and buttons to go up or down. Works with a plugged-in MIDI keyboard where the browser allows it.
- A row of 16 steps. Tap a step, then a key, or play along and it fills in.
- Hold, slide and accent on each step. Up to four bars.
- Five or six plain sounds, plus anything saved in Wave Bench.

## Order

6, then 4.
