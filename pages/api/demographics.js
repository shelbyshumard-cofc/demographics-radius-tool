// pages/api/demographics.js
import {
  geocodeAddress,
  fetchBlockGroupsInRadius,
  fetchBlockGroupACS,
  fetchGeoACS,
  aggregateBlockGroups,
  computeMetrics,
  buildResultsTable
} from '../../lib/census';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { address, radiusMiles, year } = req.body;
  if (!address || !radiusMiles || !year) {
    return res.status(400).json({ error: 'Missing required fields: address, radiusMiles, year' });
  }

  const apiKey = process.env.CENSUS_API_KEY;
  if (!apiKey) return res.status(500).json({ error: 'Census API key not configured.' });

  try {
    // 1. Geocode
    const { lat, lng, matchedAddress } = await geocodeAddress(address);

    // 2. Get FIPS codes and nearby geographies
    const { stateFips, countyFips, cityName, cityGeoId, cityType } = await fetchBlockGroupsInRadius(lat, lng, radiusMiles, year, apiKey);

    // 3. Fetch block groups for this county
    const bgData = await fetchBlockGroupACS(stateFips, countyFips, year, apiKey);

    // 4. Filter block groups by radius using centroid approximation
    // We pass block group centroids back to client to let Turf do the spatial filter
    // For server-side: use simple lat/lng bounding box pre-filter then return all BG data
    // Client will do the precise circle filter with Turf.js
    const blockGroupList = Object.entries(bgData).map(([geoid, row]) => ({
      geoid,
      state: row.state,
      county: row.county,
      tract: row.tract,
      blockGroup: row['block group'],
    }));

    // 5. Fetch county, state, city comparison data in parallel
    const [countyRaw, stateRaw, cityRaw] = await Promise.all([
      fetchGeoACS('county', stateFips, countyFips, year, apiKey),
      fetchGeoACS('state', stateFips, null, year, apiKey),
      cityGeoId ? fetchGeoACS('place', stateFips, cityGeoId, year, apiKey) : Promise.resolve(null),
    ]);

    const countyMetrics = computeMetrics(countyRaw);
    const stateMetrics = computeMetrics(stateRaw);
    const cityMetrics = cityRaw ? computeMetrics(cityRaw) : null;

    return res.status(200).json({
      lat,
      lng,
      matchedAddress,
      stateFips,
      countyFips,
      countyName: countyRaw.NAME || 'County',
      stateName: stateRaw.NAME || 'State',
      cityName: cityName || null,
      cityGeoId,
      bgData,       // full BG data for client-side radius aggregation
      blockGroupList,
      countyMetrics,
      stateMetrics,
      cityMetrics,
    });

  } catch (err) {
    console.error('Demographics API error:', err);
    return res.status(500).json({ error: err.message || 'Unexpected error' });
  }
}

export const config = {
  api: { responseLimit: '50mb' }
};
