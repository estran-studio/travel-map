#!/usr/bin/env node

/**
 * Re-places photos whose GPS position is obviously wrong (stale fix, wrong cache...).
 *
 * A photo is an outlier when it sits too far from the photos taken just before it for the
 * time elapsed, and the following photos do not confirm the jump (see `withoutOutliers`).
 * Its position is then estimated from the nearest trustworthy photos before and after it:
 * the point on the road between them that matches its timestamp. The photo is flagged with
 * `positionEstimated: true`.
 *
 * Usage: node fix-photo-positions.js <data_dir> [--apply]
 * Without --apply it only lists what would change. Run build-routes.js afterwards.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
	STOP_RADIUS_KM,
	distanceKm,
	legBetween,
	saveCache,
	withoutOutliers,
	writeItinerary
} from './build-routes.js';

/** Point at `fraction` (0..1) of the polyline's length; `line` is `[lat, lng][]`. */
function pointAlong(line, fraction) {
	const lengths = [0];
	for (let i = 1; i < line.length; i++) {
		lengths.push(
			lengths[i - 1] +
				distanceKm({ lat: line[i - 1][0], lng: line[i - 1][1] }, { lat: line[i][0], lng: line[i][1] })
		);
	}
	const target = lengths.at(-1) * fraction;
	let i = 1;
	while (i < line.length - 1 && lengths[i] < target) i++;
	const span = lengths[i] - lengths[i - 1] || 1;
	const t = Math.min(1, Math.max(0, (target - lengths[i - 1]) / span));
	return {
		lat: line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t,
		lng: line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t
	};
}

async function estimate(photo, before, after) {
	if (!before || !after) {
		const only = before ?? after;
		return only ? { lat: only.lat, lng: only.lng } : null;
	}
	const span = after.time - before.time;
	const fraction = span > 0 ? (photo.time - before.time) / span : 0.5;
	const leg = await legBetween(before, after);
	return pointAlong(leg, Math.min(1, Math.max(0, fraction)));
}

async function main() {
	const args = process.argv.slice(2);
	const apply = args.includes('--apply');
	const dataArg = args.find((arg) => !arg.startsWith('--'));
	if (!dataArg) throw new Error('Usage: node fix-photo-positions.js <data_dir> [--apply]');
	const dataDir = path.resolve(dataArg);

	for (const travelDir of fs.readdirSync(dataDir)) {
		const travelFile = path.join(dataDir, travelDir, 'travel.json');
		if (!fs.existsSync(travelFile)) continue;
		const travel = JSON.parse(fs.readFileSync(travelFile, 'utf8'));

		// Every photo of the travel in time order, across chapters.
		const items = [];
		const itineraries = new Map();
		for (const id of travel.itineraries) {
			const file = path.join(dataDir, travelDir, id, `${id}.json`);
			const itinerary = JSON.parse(fs.readFileSync(file, 'utf8'));
			itineraries.set(id, { file, itinerary });
			const photos = [
				...(itinerary.photoClusters ?? []).flatMap((cluster) => cluster.photos),
				...(itinerary.independentPhotos ?? [])
			];
			for (const photo of photos.filter((p) => p.position)) {
				items.push({
					id,
					photo,
					lat: photo.position.latitude,
					lng: photo.position.longitude,
					time: Date.parse(photo.date)
				});
			}
		}
		items.sort((a, b) => a.time - b.time);

		// Photos taken at one place are judged together, as one stop.
		const stops = [];
		for (const item of items) {
			const stop = stops.at(-1);
			if (stop && distanceKm(stop, item) < STOP_RADIUS_KM) stop.members.push(item);
			else stops.push({ lat: item.lat, lng: item.lng, time: item.time, members: [item] });
		}
		const { kept, dropped: droppedStops } = withoutOutliers(stops, null);
		const dropped = droppedStops.flatMap((stop) => stop.members);
		console.log(`== ${travelDir}: ${dropped.length} misplaced photo(s) of ${items.length}`);

		const touched = new Set();
		for (const item of dropped) {
			const before = kept.findLast((k) => k.time <= item.time);
			const after = kept.find((k) => k.time >= item.time);
			const guess = await estimate(item, before, after);
			if (!guess) continue;
			console.log(
				`  ${item.id}/${item.photo.id} ${item.photo.date}  ` +
					`${item.lat.toFixed(3)},${item.lng.toFixed(3)} -> ${guess.lat.toFixed(3)},${guess.lng.toFixed(3)}`
			);
			if (!apply) continue;
			item.photo.position = {
				latitude: Math.round(guess.lat * 1e6) / 1e6,
				longitude: Math.round(guess.lng * 1e6) / 1e6
			};
			item.photo.positionEstimated = true;
			touched.add(item.id);
		}

		for (const id of touched) {
			const { file, itinerary } = itineraries.get(id);
			writeItinerary(file, itinerary);
		}
		saveCache();
	}
	if (!apply) console.log('\nDry run: pass --apply to write the changes.');
}

main().catch((error) => {
	console.error(error);
	process.exit(1);
});
