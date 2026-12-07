/**
 * Color extraction utility inspired by ColorThief.
 * Samples artwork pixels to find the dominant vibrant accent color.
 * Safe for base64 data URIs and remote URLs with fallback.
 */
export function extractCoverColor(imageSrc, callback) {
  if (!imageSrc || typeof imageSrc !== 'string') {
    callback(null);
    return;
  }

  const img = new Image();
  // Do NOT set crossOrigin on data URIs as Chromium will mark canvas tainted
  if (!imageSrc.startsWith('data:')) {
    img.crossOrigin = 'anonymous';
  }

  img.onload = () => {
    try {
      const canvas = document.createElement('canvas');
      const size = 32;
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        callback(null);
        return;
      }

      ctx.drawImage(img, 0, 0, size, size);
      const imgData = ctx.getImageData(0, 0, size, size).data;

      // Group pixels into coarse color clusters so vibrant colors win while
      // tiny <4% accents (e.g. a small yellow dress on a 90% purple cover) don't hijack the whole screen.
      const clusterMap = new Map();
      let totalVibrantPixels = 0;

      for (let i = 0; i < imgData.length; i += 4) {
        const r = imgData[i];
        const g = imgData[i + 1];
        const b = imgData[i + 2];
        const a = imgData[i + 3];

        if (a < 128) continue;

        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const sat = max === 0 ? 0 : (max - min) / max;
        const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

        // Skip near-black, near-white, or completely desaturated grays
        if (lum < 0.12 || lum > 0.92) continue;
        if (sat < 0.18) continue;

        const score = sat * 2.2 + (1 - Math.abs(lum - 0.52) * 1.5);
        const key = `${r >> 5}_${g >> 5}_${b >> 5}`;
        let cluster = clusterMap.get(key);
        if (!cluster) {
          cluster = { rSum: 0, gSum: 0, bSum: 0, scoreSum: 0, count: 0 };
          clusterMap.set(key, cluster);
        }
        cluster.rSum += r;
        cluster.gSum += g;
        cluster.bSum += b;
        cluster.scoreSum += score;
        cluster.count += 1;
        totalVibrantPixels += 1;
      }

      if (clusterMap.size === 0) {
        // Fallback for monochrome / black & white / silver albums (e.g. Sade Love Deluxe)
        let totalR = 0;
        let totalG = 0;
        let totalB = 0;
        let count = 0;
        for (let i = 0; i < imgData.length; i += 4) {
          const r = imgData[i];
          const g = imgData[i + 1];
          const b = imgData[i + 2];
          const a = imgData[i + 3];
          if (a < 128) continue;
          const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
          if (lum > 0.08 && lum < 0.95) {
            totalR += r;
            totalG += g;
            totalB += b;
            count++;
          }
        }
        if (count > 0) {
          const avgR = Math.round(totalR / count);
          const avgG = Math.round(totalG / count);
          const avgB = Math.round(totalB / count);
          callback(`rgb(${avgR}, ${avgG}, ${avgB})`);
          return;
        }
        callback('rgb(235, 238, 245)');
        return;
      }

      const allClusters = Array.from(clusterMap.values());
      const minAreaCount = Math.max(4, Math.floor(totalVibrantPixels * 0.04));
      const areaCandidates = allClusters.filter((c) => c.count >= minAreaCount);
      const candidates = areaCandidates.length > 0 ? areaCandidates : allClusters;

      candidates.sort((a, b) => (b.scoreSum / b.count) - (a.scoreSum / a.count));
      const best = candidates[0];
      callback(`rgb(${Math.round(best.rSum / best.count)}, ${Math.round(best.gSum / best.count)}, ${Math.round(best.bSum / best.count)})`);
    } catch {
      callback(null);
    }
  };

  img.onerror = () => {
    callback(null);
  };

  img.src = imageSrc;
}

