# Architecture: spec 253

- `src/api/camera-pictures.ts`: `CameraPictures`, the picture kept per camera, the read shared by simultaneous requests, the thumbnails. `sharp` is imported at the first thumbnail: it refuses processors without x86-64-v2 at import, which must not stop Sowel.
- `src/api/routes/camera.ts`: `GET .../camera/snapshot?width=&maxAge=`, `X-Picture-Age`. It forgets a camera's picture on `equipment.data.changed` with `false`.
- `ui/src/lib/camera-pictures.ts`: the pictures of the app, read by `useCameraSnapshot` through `useSyncExternalStore`, so a view opens on what another one read. Each keeps its own size, unless another is more than a minute newer. `useEquipments` erases one when its monitoring is turned off on any page, `useAuth` all of them on sign-out.

`sharp` adds about 19 MB of installed files on one platform. It ships prebuilt binaries for amd64 and arm64: nothing to compile in the image.
