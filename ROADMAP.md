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
- To test first: how closely two real phones can agree on the time. The test page is `two_phones_test.html`, and `sonic_server/duo.js` passes the messages. Waiting on results from two real phones.

### 5. Wave Bench
Built. It opens as an oscilloscope on the microphone. Common waves is one tap in, and the sound designer one more. Still to do:

- Tapes on pads play live but don't go onto a new tape when you record. For that, the tape on the pad would have to be packed inside the new one.

### 6. Keys and Steps

Since then: it opens on 16 colour pads for the beat, with the keys as the tune over it. Perform and Edit are separate: in Edit, a pad can be given a drum, a chord, a recorded clip or a tape. Clips and tapes on pads stay on the phone.
Built. One note to a step, so for chords record a second layer.

## Order

Only 4 is left.

### Band Room on several phones
Built: up to four phones, `sonic_suite/sonic-far.js` and `sonic_server/band.js`. Opened from `keys_steps_synth.html?play`, which nothing links to yet. Still to do: saving a room to a tape, Build it up, and other synths. Hold-to-talk is in `sonic_suite/sonic-talk.js`; nothing anybody says is kept.
