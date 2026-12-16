# Desktop background images

Hold the right mouse button on an empty part of Home to open **Home background**.
Choose a JPG, PNG, or still WebP using the native file picker. Each appearance
keeps its own image, palette, framing, and text shading.

The preview uses the same full-resolution image, aspect ratio, fit, position,
and shading as Home, inside the visible area below the title/navigation bars.
Drag it or use arrow keys to position the image; Shift
moves in larger steps. **Fill Home** crops directly from the full image to the
current window. **Keep the full image** shows the complete image over a small,
prepared blurred backdrop. **Save changes** commits the preview; closing the
editor discards unsaved framing changes. The save controls remain visible while
the editor scrolls.

Original resolution is the default. It retains native pixel dimensions without
an automatic 1080p/4K enlargement, baked landscape crop, sharpening, animated
zoom, or color filter. Text shading is adjustable independently of the image.
The advanced resolution choices enlarge the long edge, with output bounded by
8K and the pixel budget. Enlargement does not recreate absent source detail.

## Storage and processing

- The original bytes are copied into the private application data directory;
  the selected file is never changed. Rendering always starts from this copy.
- A lossless PNG display copy has normalized orientation and an explicit sRGB
  color profile. Display copies do not contain the original EXIF metadata.
- Framing, window resizing, and text shading do not re-encode the image.
  Explicit enlargement prepares another full image rather than a fixed crop.
- Sharp decoding, color conversion, thumbnails, and palette generation run in
  a worker thread. Imports are limited to 50 MB, 48 megapixels, and 16,384 pixels
  per edge. Content signatures and decoded formats must agree; vector and
  animated inputs are rejected. Processing has decoder and worker timeouts.
- Background IPC checks both the exact main window/frame and the app page.
  The native picker runs in the main process; renderer requests cannot provide
  a local path to read. The compatibility byte-import API has the same checks
  and limits.
- Changes are serialized with a bounded queue. Files are prepared before an
  atomic manifest replacement; failed imports or commits retain the previous
  state and remove staged files, including empty partial output.
- Cleanup is limited to regular files in managed storage and keeps files still
  referenced by either appearance. Foreign paths and symlinks are rejected.
- Existing installations rebuild from their untouched original instead of an
  old cropped render. Legacy enlargement resets to original resolution; new
  enlargement remains an explicit choice. Missing or damaged display copies
  rebuild automatically.

## Validation

`npm run test:background` covers decoded pixel equality for a detailed 4K image,
original byte preservation, EXIF orientation, display metadata, cheap framing,
restarts, old-installation migration, invalid files, oversized headers, disk
commit failures, interrupted processing, partial-file cleanup, queue bounds,
concurrent changes, theme isolation, enlargement, and cache recovery.

`npm run test:background-ui` exercises the native picker, cancel/retry, drag and
keyboard placement, save/discard behavior, full-image framing, shading, a visible
save footer, four window aspect ratios, 2x display scaling, palette preview and
application, theme separation, reset, and restart persistence. A separate real
renderer with the preload bridge is denied all six background operations.

The packaged Windows executable was also exercised with a temporary profile and
an isolated copy of the user's 1920 × 1440 background. Its old 7680 × 4320 crop
migrates to native dimensions; import leaves the UI rendering and the original
user profile stays untouched. Authentication is a UI fixture in this packaged
check; it does not perform account sign-in or cloud writes.

The existing palette, original-render, appearance-publication, and Home-copy
regressions are also checked. The old audiobook-only desktop smoke script does
not match this branch's multimedia Home; it fails on the previously built
installer source as well as the current source.
