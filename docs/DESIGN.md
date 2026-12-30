# Design: Smooth AF Driving

Every screen, every tap and the known rough spots are in `docs/wireframes.html`. This is the look and the voice.

**The feel.** A calm car at night. Near-black, warm white, one tangerine glow.

## Look
- Colours and fonts are set once in `src/styles/variables.css`. Use those names, never a new hex value.
- Tangerine is the main action and the score. Green is smooth, amber is a warning, red is harsh, blue is a turn.
- Barlow Condensed for big numbers and titles (`--serif` is its old name), DM Sans for reading, JetBrains Mono for labels.
- The score is the biggest thing on its screen. One main button, full width, at the bottom where a thumb reaches.
- One stylesheet per screen. Edit the rule that's there, don't stack a new one under it.
- Pictures over paragraphs, above all in lessons.
- The Smooth AF Footy site has its own look (navy, teal, pink). Don't mix the two.

## Voice
- Calm, unhurried, a bit cheeky. Name the feeling first, then a way through it.
- Talk about the next drive, not the mistake: "Roll into the throttle. Count to two."
- Plain English for car trouble. Never scold, never scare.

## Before calling a screen done
Run the `verify` skill and look at the pictures at phone size. Check long words, the notch, and reduced motion.

## Open questions (the owner decides)
- One back control for every screen (wireframes F9), and one set of car icons (Q11).
