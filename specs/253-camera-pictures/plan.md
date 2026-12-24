# Plan: spec 253

- [x] Server: kept picture, thumbnails
- [x] App: shared pictures
- [x] Tests, docs, specs index
- [ ] In the Docker image, then on the maintainer's house: times before and after

## Test Plan

| Module              | Scenario                                            | Expected                                   |
| ------------------- | --------------------------------------------------- | ------------------------------------------ |
| `CameraPictures`    | Young, old, simultaneous, other camera or address   | One read, or another                       |
| `CameraPictures`    | One minute, turned off, turned off during a read    | Nothing kept                               |
| `CameraPictures`    | Refusal; thumbnail impossible; real thumbnail       | Tried again; full picture; 480 px, lighter |
| Route               | Default, `maxAge`, monitoring off, wrong parameters | As FR2, FR4 and FR6; 400                   |
| `camera-pictures`   | Sizes, replacement, age, sign-out                   | As FR1 and FR4                             |
| `useCameraSnapshot` | Second page, refresh, monitoring off and on         | At once; read again; nothing sharp         |
