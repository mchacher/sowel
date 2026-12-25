/** The last view kept of a camera, blurred to fill its frame (spec 248, FR12). */
export function CameraLastPicture({ src, compact = false }: { src: string; compact?: boolean }) {
  return (
    <span className="block w-full h-full overflow-hidden">
      {/* Larger than the frame: a blur fades at its edges. */}
      <img
        src={src}
        alt=""
        className={`w-full h-full object-cover scale-110 ${compact ? "blur-xs" : "blur-sm"}`}
      />
    </span>
  );
}
