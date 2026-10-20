"""Rectilinear (gnomonic) view out of an equirectangular panorama.
usage: pano_view.py in.webp out.webp W H hfov_deg u_centre pitch_deg

The TT Virtual Showroom overview's pictures are cut from its own HD panoramas
with this (run from frontend/src/assets/showroom/; negative pitch looks up):
  showroom-hero.webp         showroom-lobby-hd        2560 1120 128 0.405  -9
  zone-lobby.webp            showroom-lobby-hd         800  480  96 0.5    -8
  zone-gallery.webp          showroom-gallery-hd       800  480  72 0.25   -6
  zone-living-wing.webp      showroom-living-wing-hd   800  480  74 0.225  -6
  zone-kitchen-wing.webp     showroom-kitchen-wing-hd  800  480  74 0.215  -6
  zone-bedroom-wing.webp     showroom-bedroom-wing-hd  800  480  74 0.19   -6
"""
import sys, cv2, numpy as np
src, out, W, H, fov, u0, pitch = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), float(sys.argv[5]), float(sys.argv[6]), float(sys.argv[7])
im = cv2.imread(src); ph, pw = im.shape[:2]
f = (W / 2) / np.tan(np.radians(fov) / 2)
x, y = np.meshgrid(np.arange(W) - W / 2 + 0.5, np.arange(H) - H / 2 + 0.5)
d = np.stack([x, -y, np.full_like(x, f)], -1); d /= np.linalg.norm(d, axis=-1, keepdims=True)
p = np.radians(pitch); R = np.array([[1, 0, 0], [0, np.cos(p), -np.sin(p)], [0, np.sin(p), np.cos(p)]])
d = d @ R.T
lon = np.arctan2(d[..., 0], d[..., 2]); lat = np.arcsin(np.clip(d[..., 1], -1, 1))
mx = ((u0 + lon / (2 * np.pi)) % 1.0) * pw; my = (0.5 - lat / np.pi) * ph
v = cv2.remap(im, mx.astype(np.float32), my.astype(np.float32), cv2.INTER_CUBIC, borderMode=cv2.BORDER_WRAP)
cv2.imwrite(out, v, [cv2.IMWRITE_WEBP_QUALITY, 86])
