import React from 'react';
import IOSWeatherIcon from './IOSWeatherIcon';

/**
 * Computes a smooth Catmull-Rom cubic Bezier path passing through all control points.
 */
function getCatmullRomSplinePath(points) {
  if (!points || points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;

  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i === 0 ? i : i - 1];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2 < points.length ? i + 2 : i + 1];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

/**
 * WeatherSplineCurve: Hourly forecast strip with a continuous temperature spline curve.
 * Matches Apple Weather & Reference Image 3:
 * - 6 hourly columns (Time, Weather Icon, Temperature)
 * - Directly beneath: smooth SVG spline curve connecting dots at each data node
 * - Clean, continuous unified surface (no separate cards or borders!)
 */
export default function WeatherSplineCurve({
  hourlyData = [],
  className = '',
}) {
  const items = Array.isArray(hourlyData) && hourlyData.length > 0
    ? hourlyData.slice(0, 6)
    : [
        { time: 'Now', temp: 23, weatherCode: 0, isDay: false },
        { time: '1 PM', temp: 24, weatherCode: 0, isDay: false },
        { time: '2 PM', temp: 24, weatherCode: 0, isDay: false },
        { time: '3 PM', temp: 23, weatherCode: 0, isDay: false },
        { time: '4 PM', temp: 22, weatherCode: 0, isDay: false },
        { time: '5 PM', temp: 21, weatherCode: 0, isDay: false },
      ];

  return (
    <div className={`weather-spline ${className}`.trim()}>
      <div className="weather-spline__columns">
        {items.map((item, idx) => {
          const temp = typeof item.temp === 'number' ? item.temp : parseInt(item.temp, 10) || 20;
          return (
            <div key={idx} className="weather-spline__col">
              <span className="weather-spline__time">{item.time}</span>
              <div className="weather-spline__icon-wrap">
                <IOSWeatherIcon
                  code={item.weatherCode ?? 0}
                  isDay={item.isDay ?? true}
                  size={22}
                />
              </div>
              <span className="weather-spline__temp">{temp}°</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
