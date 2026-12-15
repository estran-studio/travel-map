#!/usr/bin/env node

/**
 * Builds a clean, road-following route for every itinerary of a travel.
 *
 * Photo positions are sparse and noisy, so the route is derived rather than copied:
 *  1. photos are ordered by time and photos taken at the same place collapse into one stop;
 *  2. stops that jump impossibly far for the elapsed time (stale GPS) are ignored;
 *  3. consecutive stops are joined by the real road/ferry route (Valhalla), which also fills
 *     the stretches where no photo was taken; a straight line is the fallback;
 *  4. each itinerary starts where the previous one ended, so the whole trip is one line;
 *  5. the result is simplified and stored in `route.path`.
 *
 * Usage: node build-routes.js <data_dir> [travel_id]
 * Network answers are cached in `.route-cache.json` next to this script.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const VALHALLA = 'https://valhalla1.openstreetmap.de/route';
// Valhalla's public instance refuses routes over 1500 km; OSRM's demo server has no such limit
// (but knows no ferries).
const OSRM = 'https://router.project-osrm.org/route/v1/driving';
const VALHALLA_MAX_KM = 1500;
const CACHE_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '.route-cache.json');

/** Photos closer than this are the same stop. */
export const STOP_RADIUS_KM = 2;
/** Average speed no road trip reaches: faster than this between two stops means a GPS outlier. */
const MAX_SPEED_KMH = 80;
/** Short hops are never outliers, however little time separates them. */
const OUTLIER_MIN_KM = 100;
/** A road route this much longer than the straight line is not believable: draw a line. */
const MAX_DETOUR = 3;
const SIMPLIFY_METERS = 60;
const REQUEST_DELAY_MS = 120;

const EARTH_RADIUS_KM = 6371;
const rad = Math.PI / 180;

/** @typedef {{ lat: number, lng: number, time: number }} Stop */

export function distanceKm(a, b) {
	const h =
		Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
		Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
	return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

export const hoursBetween = (a, b) => Math.max(Math.abs(b.time - a.time) / 3.6e6, 0.25);
const speedKmh = (a, b) => distanceKm(a, b) / hoursBetween(a, b);
export const unreachable = (a, b) => distanceKm(a, b) > OUTLIER_MIN_KM && speedKmh(a, b) > MAX_SPEED_KMH;

/** Time-ordered stops of an itinerary: photos within STOP_RADIUS_KM of the current stop merge. */
function stopsOf(itinerary) {
	const photos = [
		...(itinerary.photoClusters ?? []).flatMap((cluster) => cluster.photos),
		...(itinerary.independentPhotos ?? [])
	]
		.filter((photo) => photo.position)
		.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));

	/** @type {Stop[]} */
	const stops = [];
	for (const photo of photos) {
		const stop = {
			lat: photo.position.latitude,
			lng: photo.position.longitude,
			time: Date.parse(photo.date)
		};
		const last = stops.at(-1);
		if (last && distanceKm(last, stop) < STOP_RADIUS_KM) continue;
		stops.push(stop);
	}
	return stops;
}

/** How many nearby stops (in time order, each side) a stop is compared with. */
const OUTLIER_WINDOW = 6;
/** A stop contradicted by a single neighbour is blamed only above this detour. */
const OUTLIER_DETOUR_KM = 300;

/**
 * Drops positions that cannot be right. A stop is compared with its neighbours in time; the
 * one contradicting the most of them (at least two) is dropped first, then the rest is
 * re-evaluated. It is only dropped when the trusted stops around it agree with each other:
 * a real relocation (a flight) leaves two consistent sides and nothing is removed.
 * `previous`, if given, is a trusted stop that precedes `stops` and is never dropped.
 */
export function withoutOutliers(stops, previous) {
	const all = previous ? [previous, ...stops] : [...stops];
	const alive = all.map(() => true);
	const first = previous ? 1 : 0;
	const dropped = [];
	/** Stops judged to be real relocations: not candidates any more. */
	const accepted = new Set();

	const neighbours = (i) => {
		const near = [];
		for (let step = 1, seen = 0; i - step >= 0 && seen < OUTLIER_WINDOW; step++) {
			if (!alive[i - step]) continue;
			seen++;
			near.push(all[i - step]);
		}
		for (let step = 1, seen = 0; i + step < all.length && seen < OUTLIER_WINDOW; step++) {
			if (!alive[i + step]) continue;
			seen++;
			near.push(all[i + step]);
		}
		return near;
	};

	/** Nearest trusted stop before, and nearest different place after (-1 / length if none). */
	const around = (i) => {
		let before = i - 1;
		while (before >= 0 && !alive[before]) before--;
		let after = i + 1;
		while (after < all.length && (!alive[after] || distanceKm(all[i], all[after]) < STOP_RADIUS_KM))
			after++;
		return { before, after };
	};

	/** Extra distance travelled by going through the stop instead of straight past it. */
	const detourKm = (i) => {
		const { before, after } = around(i);
		if (before < 0 || after >= all.length) return 0;
		return (
			distanceKm(all[before], all[i]) +
			distanceKm(all[i], all[after]) -
			distanceKm(all[before], all[after])
		);
	};

	for (;;) {
		let worst = -1;
		let worstScore = [0, 0];
		for (let i = first; i < all.length; i++) {
			if (!alive[i] || accepted.has(i)) continue;
			const count = neighbours(i).filter(
				(other) => distanceKm(all[i], other) >= STOP_RADIUS_KM && unreachable(all[i], other)
			).length;
			if (!count) continue;
			const detour = detourKm(i);
			// Two contradictions are enough; a single one needs a big detour to blame this stop
			// rather than the one it contradicts.
			if (count < 2 && detour < OUTLIER_DETOUR_KM) continue;
			if (count > worstScore[0] || (count === worstScore[0] && detour > worstScore[1])) {
				worst = i;
				worstScore = [count, detour];
			}
		}
		if (worst < 0) break;

		const { before, after } = around(worst);
		const bridged = before < 0 || after >= all.length || !unreachable(all[before], all[after]);
		if (!bridged) {
			// A relocation, not a glitch: leave this stop alone and look at the others.
			accepted.add(worst);
			continue;
		}
		alive[worst] = false;
		dropped.push(all[worst]);
	}

	return { kept: all.filter((_, i) => alive[i] && i >= first), dropped };
}

function decodePolyline6(encoded) {
	const points = [];
	let index = 0;
	let lat = 0;
	let lng = 0;
	const next = () => {
		let result = 0;
		let shift = 0;
		let byte;
		do {
			byte = encoded.charCodeAt(index++) - 63;
			result |= (byte & 0x1f) << shift;
			shift += 5;
		} while (byte >= 0x20);
		return result & 1 ? ~(result >> 1) : result >> 1;
	};
	while (index < encoded.length) {
		lat += next();
		lng += next();
		points.push({ lat: lat / 1e6, lng: lng / 1e6 });
	}
	return points;
}

const cache = fs.existsSync(CACHE_FILE) ? JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')) : {};
export const saveCache = () => fs.writeFileSync(CACHE_FILE, JSON.stringify(cache));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const round = (value) => Math.round(value * 1e4) / 1e4;
const keyOf = (a, b) => [a.lat, a.lng, b.lat, b.lng].map(round).join(',');

/** Road geometry and length (km) from OSRM, for stretches too long for Valhalla. */
async function osrmRoute(a, b) {
	const url = `${OSRM}/${a.lng},${a.lat};${b.lng},${b.lat}?overview=full&geometries=polyline6`;
	const response = await fetch(url);
	await sleep(REQUEST_DELAY_MS);
	if (!response.ok) return null;
	const { routes } = await response.json();
	if (!routes?.length) return null;
	return { shape: decodePolyline6(routes[0].geometry), roadKm: routes[0].distance / 1000 };
}

/** Road/ferry geometry between two stops, or a straight line when no sensible route exists. */
export async function legBetween(a, b) {
	const key = keyOf(a, b);
	if (cache[key]) return cache[key];

	const straight = [a, b].map(({ lat, lng }) => [lat, lng]);
	let leg = straight;
	try {
		let found = null;
		if (distanceKm(a, b) * 1.2 < VALHALLA_MAX_KM) {
			const response = await fetch(VALHALLA, {
				method: 'POST',
				body: JSON.stringify({
					locations: [a, b].map(({ lat, lng }) => ({ lat, lon: lng })),
					costing: 'auto',
					costing_options: { auto: { use_ferry: 0.8 } }
				})
			});
			await sleep(REQUEST_DELAY_MS);
			if (response.ok) {
				const { trip } = await response.json();
				found = { shape: decodePolyline6(trip.legs[0].shape), roadKm: trip.summary.length };
			}
		}
		found ??= await osrmRoute(a, b);
		if (!found) console.log(`    no route: straight line`);
		else if (found.roadKm > MAX_DETOUR * distanceKm(a, b) + 50)
			console.log(`    no sensible road (${Math.round(found.roadKm)} km): straight line`);
		else leg = found.shape.map((p) => [p.lat, p.lng]);
	} catch (error) {
		console.log(`    routing failed (${error.message}): straight line`);
		return straight; // transient: do not cache
	}
	cache[key] = leg;
	return leg;
}

/** Douglas–Peucker on a local flat projection. */
function simplify(points, toleranceMeters) {
	if (points.length < 3) return points;
	const scale = Math.cos(points[0][0] * rad);
	const project = ([lat, lng]) => [lng * 111320 * scale, lat * 110540];
	const xy = points.map(project);
	const keep = new Uint8Array(points.length);
	keep[0] = keep[points.length - 1] = 1;
	const stack = [[0, points.length - 1]];
	while (stack.length) {
		const [from, to] = stack.pop();
		const [ax, ay] = xy[from];
		const [bx, by] = xy[to];
		const length = Math.hypot(bx - ax, by - ay) || 1;
		let worst = -1;
		let worstDistance = toleranceMeters;
		for (let i = from + 1; i < to; i++) {
			const d = Math.abs((by - ay) * xy[i][0] - (bx - ax) * xy[i][1] + bx * ay - by * ax) / length;
			if (d > worstDistance) {
				worstDistance = d;
				worst = i;
			}
		}
		if (worst >= 0) {
			keep[worst] = 1;
			stack.push([from, worst], [worst, to]);
		}
	}
	return points.filter((_, i) => keep[i]);
}

/** One route point per line keeps the file readable without quadrupling its size. */
export function writeItinerary(file, itinerary) {
	const json = JSON.stringify(itinerary, null, 2).replace(
		/\{\s+"latitude": ([-\d.]+),\s+"longitude": ([-\d.]+)\s+\}\s*(?=[,\]])/g,
		'{ "latitude": $1, "longitude": $2 }'
	);
	fs.writeFileSync(file, json + '\n');
}

async function buildRoute(stops) {
	const line = [];
	for (let i = 1; i < stops.length; i++) {
		const leg = await legBetween(stops[i - 1], stops[i]);
		line.push(...(line.length ? leg.slice(1) : leg));
	}
	return simplify(line, SIMPLIFY_METERS);
}

async function main() {
	const [dataArg, onlyTravel] = process.argv.slice(2);
	if (!dataArg) throw new Error('Usage: node build-routes.js <data_dir> [travel_id]');
	const dataDir = path.resolve(dataArg);

	const travelDirs = fs
		.readdirSync(dataDir, { withFileTypes: true })
		.filter((e) => e.isDirectory() && fs.existsSync(path.join(dataDir, e.name, 'travel.json')))
		.map((e) => e.name)
		.filter((name) => !onlyTravel || name === onlyTravel);

	for (const travelDir of travelDirs) {
		const travel = JSON.parse(fs.readFileSync(path.join(dataDir, travelDir, 'travel.json'), 'utf8'));
		console.log(`== ${travelDir}`);

		/** Last trusted stop of the previous itinerary: where the next one begins. */
		let previous = null;
		for (const id of travel.itineraries) {
			const file = path.join(dataDir, travelDir, id, `${id}.json`);
			const itinerary = JSON.parse(fs.readFileSync(file, 'utf8'));
			const { kept, dropped } = withoutOutliers(stopsOf(itinerary), previous);
			for (const stop of dropped) {
				console.log(`  ${id}: ignored outlier ${stop.lat.toFixed(3)},${stop.lng.toFixed(3)}`);
			}
			if (!kept.length) continue;

			const stops = previous ? [previous, ...kept] : kept;
			const route = await buildRoute(stops);
			itinerary.route = {
				...itinerary.route,
				start: { latitude: kept[0].lat, longitude: kept[0].lng },
				end: { latitude: kept.at(-1).lat, longitude: kept.at(-1).lng },
				path: route.map(([lat, lng]) => ({ latitude: round(lat), longitude: round(lng) }))
			};
			writeItinerary(file, itinerary);
			saveCache();
			console.log(`  ${id}: ${kept.length} stops -> ${route.length} points`);
			previous = kept.at(-1);
		}
	}
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((error) => {
		console.error(error);
		process.exit(1);
	});
}
