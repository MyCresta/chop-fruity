# CHOP FRUITY! 🍉⚔️

A webcam karate-chop fruit-slicing arcade game powered by local **MediaPipe HandLandmarker** dual-hand tracking.

**Play Live:** https://mycresta.github.io/chop-fruity/

## Features
- **Dual-Hand Flat-Hand Karate Chop Tracking:** Wave and chop with 1 or 2 flat hands — glowing katana trails track your hand blade and sweep velocity locally.
- **Exact Angle & Offset Fruit Slicing:** Every fruit splits cleanly along the exact angle and cut line where your chopping motion intersects it, spraying juice splatters across the dojo wall.
- Slice the watermelon for Classic, the orange for Timed, or the pineapple for Zen. Swipe with your wrist or mouse.
- Classic starts with three lives. A bomb or missed fruit costs one life, followed by 1.2 seconds of protection. Timed runs for 60 seconds with a 50-point bomb penalty and combo reset. Zen runs for 60 seconds without bombs.
- Best scores are saved per mode in this browser when the round ends.

## Local Development
```bash
npm install
npm run dev
```
