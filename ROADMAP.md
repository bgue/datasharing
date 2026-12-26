# Roadmap: next synths

Nothing here is built yet. Names are placeholders.

## What makes something an instrument here

- One sound. No band, no beat underneath, no notes that play themselves.
- Each movement does one thing, and it always does the same thing.
- You can play it badly. It gets better with practice.
- It records to a tape like the others.

## Simple instruments, played with the phone's sensors

### 1. Long Drone
Two strings holding one note for as long as you like. Put a thumb down to start it.

- Turn around (compass): brings in one overtone at a time, so each direction has its own colour.
- Lean (gravity): pulls the second string out of tune. You hear it wobble, and level is in tune.
- Tip (gravity): darker or brighter.
- Everything moves slowly. A quick jerk does very little.
- Settings: the note, and how far apart the strings are (same, fifth, octave).

### 2. Singing Bowl
Hold the phone flat and move it in small circles to keep the bowl ringing.

- Circling speed (gyroscope): louder as you go. Too fast and it rattles. Stop and it fades by itself.
- Tap the back (accelerometer): strikes it.
- Settings: three bowl sizes.

### 3. Compass Bells
Eight bells standing in a circle around you. Face one and flick the phone to ring it.

- Direction (compass) picks the bell. How hard you flick (accelerometer) is how loud.
- No picture needed after a while. You learn where the notes are.
- Settings: the scale.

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
See a sound, draw one, and send it through effects.

- A scope across the top: the wave, and the overtones in it.
- Below it a canvas of boxes joined by lines, from the wave to the speaker. Boxes: wave, second wave, filter, envelope, wobble, crunch, echo, room, mix.
- Lines only go forward, so nothing can loop back and scream.
- Tap any line to see the wave at that point. That's the part that teaches.
- Starts with three boxes. A sound can be sent as a link.
- Sixteen pads, four rows of four, one for each saved sound. Tap a pad to play it, or hold it to save what you've made there.
- A switch turns the pads into sixteen notes of a scale, low at the bottom left, all playing the sound you're working on.
- The pads record to a tape.
- A pad can hold one of your tapes instead of a sound. Pick it from My tapes. Tap to start it on the next bar, tap again to stop. A switch on the pad chooses once or round and round.
- The phone turns the tape into plain sound when you put it on a pad, so several can play at once. That takes about as long as the tape does. If you change the tape later, the pad offers to update.
- It works with a tape somebody sent you too. When you open one, there's a "Put it on a pad" choice, and that keeps a copy on your phone, so it still plays after the link expires. The pad shows who made it, and so does the tape's Info if you record with it and send it on.
- A shared tape on a pad doesn't change by itself. If they send you a newer one, you choose whether to swap it.
- To decide: tapes at different speeds (stretch them, or only allow matching ones), how many tapes at once an older phone can hold, and how a tape recorded with tape pads gets sent to somebody who doesn't have those tapes.

### 6. Keys and Steps
A normal piano keyboard with a step sequencer.

- Two octaves, black and white keys, and buttons to go up or down. Works with a plugged-in MIDI keyboard where the browser allows it.
- A row of 16 steps. Tap a step, then a key, or play along and it fills in.
- Hold, slide and accent on each step. Up to four bars.
- Five or six plain sounds, plus anything saved in Wave Bench.

## Order

1, then 6, then 5, then 4. Two and 3 share most of their code with 1.
