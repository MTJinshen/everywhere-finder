// ---- Category definitions: each maps to a real OpenStreetMap tag ----
const CATEGORIES = [
  { id: "restaurant",   label: "Restaurants",   key: "amenity", tag: "restaurant",     hasFood: true,  icon: "🍽️", color: "#e74c3c" },
  { id: "cafe",         label: "Cafes",         key: "amenity", tag: "cafe",           hasFood: true,  icon: "☕", color: "#8e5a3f" },
  { id: "fast_food",    label: "Fast Food",     key: "amenity", tag: "fast_food",      hasFood: true,  icon: "🍔", color: "#f39c12" },
  { id: "bar_pub",      label: "Bars & Pubs",   key: "amenity", tag: "bar|pub",        hasFood: false, icon: "🍺", color: "#d4a017" },
  { id: "atm",          label: "ATMs",          key: "amenity", tag: "atm",            hasFood: false, icon: "🏧", color: "#27ae60" },
  { id: "pharmacy",     label: "Pharmacies",    key: "amenity", tag: "pharmacy",       hasFood: false, icon: "💊", color: "#2980b9" },
  { id: "fuel",         label: "Gas Stations",  key: "amenity", tag: "fuel",           hasFood: false, icon: "⛽", color: "#c0392b" },
  { id: "supermarket",  label: "Supermarkets",  key: "shop",    tag: "supermarket",    hasFood: false, icon: "🛒", color: "#16a085" },
  { id: "gym",          label: "Gyms",          key: "leisure", tag: "fitness_centre", hasFood: false, icon: "💪", color: "#9b59b6" },
  { id: "park",         label: "Parks",         key: "leisure", tag: "park",           hasFood: false, icon: "🌳", color: "#27ae60" },
  { id: "hotel",        label: "Hotels",        key: "tourism", tag: "hotel",          hasFood: false, icon: "🏨", color: "#34495e" },
  { id: "hospital",     label: "Hospitals",     key: "amenity", tag: "hospital",       hasFood: false, icon: "🏥", color: "#e74c3c" },
];

function getCategoryById(id) {
  return CATEGORIES.find((c) => c.id === id);
}

// Given a raw OSM element, find which of our categories it matches,
// by checking its tag value against each category's key/tag definition.
function getCategoryForPlace(r) {
  for (const cat of CATEGORIES) {
    const acceptedTags = cat.tag.split("|");
    if (acceptedTags.includes(r.tags[cat.key])) return cat;
  }
  // Fallback: shouldn't normally happen since we only fetch what we asked for
  return CATEGORIES[0];
}

// Builds a combined Overpass query for one or more selected categories,
// grouping by OSM key (amenity/shop/leisure/tourism) since each needs its own node clause.
function buildOverpassQuery(categoryDefs, radius, lat, lng, timeoutSeconds) {
  const byKey = {};
  categoryDefs.forEach((c) => {
    if (!byKey[c.key]) byKey[c.key] = new Set();
    c.tag.split("|").forEach((t) => byKey[c.key].add(t));
  });

  const lines = Object.entries(byKey).map(([key, tagSet]) => {
    const tags = [...tagSet];
    return `  node["${key}"~"^(${tags.join("|")})$"](around:${radius},${lat},${lng});`;
  });

  return `[out:json][timeout:${timeoutSeconds}];\n(\n${lines.join("\n")}\n);\nout body;`;
}

let map;
let markerClusterGroup;
let allRestaurants = [];
let userLocation = null;
let currentRadius = 1500;
let currentSort = "distance";
let selectedCategories = new Set(["restaurant"]);
let distanceUnit = localStorage.getItem("distanceUnit") || "km";

function formatDistance(km) {
  if (distanceUnit === "mi") {
    return `${(km * 0.621371).toFixed(2)} mi`;
  }
  return `${km.toFixed(2)} km`;
}

function getSelectedCategoryDefs() {
  return [...selectedCategories].map(getCategoryById).filter(Boolean);
}

function anySelectedHasFood() {
  return getSelectedCategoryDefs().some((c) => c.hasFood);
}

// ---- Remember last-used categories, radius, and sort between visits ----
function savePreferences() {
  const prefs = {
    categories: [...selectedCategories],
    radius: currentRadius,
    sort: currentSort,
  };
  localStorage.setItem("efPreferences", JSON.stringify(prefs));
}

function loadSavedPreferences() {
  const stored = localStorage.getItem("efPreferences");
  if (!stored) return;
  try {
    const prefs = JSON.parse(stored);
    if (Array.isArray(prefs.categories) && prefs.categories.length > 0) {
      const validIds = prefs.categories.filter((id) => getCategoryById(id));
      if (validIds.length > 0) selectedCategories = new Set(validIds);
    }
    if (prefs.radius) currentRadius = prefs.radius;
    if (prefs.sort) currentSort = prefs.sort;
  } catch (error) {
    console.warn("Could not load saved preferences:", error.message);
  }
}

loadSavedPreferences();

let streetLayer = null;
let satelliteLayer = null;
let isSatelliteView = false;

function initMap(location) {
  userLocation = location;
  map = L.map('map').setView(location, 14);

  const mapLoadingOverlay = document.getElementById("mapLoadingOverlay");
  if (mapLoadingOverlay) mapLoadingOverlay.classList.add("hidden");

  streetLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
  });

  satelliteLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Tiles &copy; Esri',
    maxZoom: 19,
  });

  streetLayer.addTo(map);

  L.control.scale({ metric: true, imperial: distanceUnit === "mi" }).addTo(map);

  markerClusterGroup = L.markerClusterGroup();
  map.addLayer(markerClusterGroup);

  addUserMarker(location);

  // Click anywhere on the map (not on a marker/popup) to search that spot
  map.on("click", (e) => {
    const clickedLocation = [e.latlng.lat, e.latlng.lng];
    userLocation = clickedLocation;
    addUserMarker(clickedLocation);
    findNearbyRestaurants(clickedLocation);
    showToast("Searching this location", "info");
  });

  findNearbyRestaurants(location);
  renderFavorites();
  renderRecentlyViewed();
}

let userMarker = null;

function addUserMarker(location) {
  const userIcon = L.divIcon({
    className: "user-location-marker",
    html: '<div class="user-dot"></div><div class="user-pulse"></div>',
    iconSize: [20, 20],
    iconAnchor: [10, 10],
  });

  if (userMarker) {
    userMarker.setLatLng(location);
  } else {
    userMarker = L.marker(location, { icon: userIcon, zIndexOffset: 1000 }).addTo(map);
    userMarker.bindPopup("You are here");
  }
}

// ---- Real walking route, drawn on the map using OSRM (free, no API key) ----
let routeLayer = null;

async function showWalkingRoute(place) {
  if (!userLocation) {
    showToast("Your location isn't available yet", "error");
    return;
  }

  showToast("Loading route...", "info");

  const [startLat, startLon] = userLocation;
  const url = `https://router.project-osrm.org/route/v1/foot/${startLon},${startLat};${place.lon},${place.lat}?overview=full&geometries=geojson`;

  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Status ${response.status}`);
    const data = await response.json();

    if (!data.routes || data.routes.length === 0) {
      showToast("No walking route found", "error");
      return;
    }

    const route = data.routes[0];
    const coords = route.geometry.coordinates.map(([lon, lat]) => [lat, lon]);

    if (routeLayer) {
      map.removeLayer(routeLayer);
    }

    routeLayer = L.polyline(coords, {
      color: "#3498db",
      weight: 5,
      opacity: 0.8,
    }).addTo(map);

    map.fitBounds(routeLayer.getBounds(), { padding: [40, 40] });

    const distanceKm = (route.distance / 1000).toFixed(2);
    const minutes = Math.round(route.duration / 60);
    showToast(`Route: ${distanceKm} km, about ${minutes} min walk`, "success");
  } catch (error) {
    console.warn("Routing failed:", error.message);
    showToast("Couldn't load a walking route right now", "error");
  }
}

// Lets map popup links (raw HTML, no direct event binding) trigger routing by place id
window.showRouteById = function (placeId) {
  const place = allRestaurants.find((p) => String(p.id) === String(placeId));
  if (place) showWalkingRoute(place);
};

function onLocationSuccess(position) {
  const loc = [position.coords.latitude, position.coords.longitude];
  if (map) {
    userLocation = loc;
    map.setView(loc, 14);
    addUserMarker(loc);
    findNearbyRestaurants(loc);
  } else {
    initMap(loc);
  }
}

function onLocationError() {
  showStatus("Location access denied — showing New York City instead.", false);
  if (!map) {
    const defaultLocation = [40.7128, -74.0060];
    initMap(defaultLocation);
  }
}

if (navigator.geolocation) {
  navigator.geolocation.getCurrentPosition(onLocationSuccess, onLocationError);
} else {
  onLocationError();
}

function showStatus(message, isError) {
  const statusEl = document.getElementById("statusMessage");
  statusEl.textContent = message;
  statusEl.classList.toggle("error", isError);
}

// ---- Toast notifications ----
function showToast(message, type) {
  let container = document.getElementById("toastContainer");
  if (!container) {
    container = document.createElement("div");
    container.id = "toastContainer";
    document.body.appendChild(container);
  }

  const toast = document.createElement("div");
  toast.className = `toast toast-${type || "info"}`;
  toast.textContent = message;
  container.appendChild(toast);

  requestAnimationFrame(() => toast.classList.add("toast-visible"));

  setTimeout(() => {
    toast.classList.remove("toast-visible");
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

// A toast with an "Undo" button, for reversible destructive actions
function showUndoToast(message, onUndo) {
  let container = document.getElementById("toastContainer");
  if (!container) {
    container = document.createElement("div");
    container.id = "toastContainer";
    document.body.appendChild(container);
  }

  const toast = document.createElement("div");
  toast.className = "toast toast-info toast-undo";

  const text = document.createElement("span");
  text.textContent = message;

  const undoBtn = document.createElement("button");
  undoBtn.type = "button";
  undoBtn.className = "toast-undo-btn";
  undoBtn.textContent = "Undo";

  toast.appendChild(text);
  toast.appendChild(undoBtn);
  container.appendChild(toast);

  requestAnimationFrame(() => toast.classList.add("toast-visible"));

  const dismiss = () => {
    toast.classList.remove("toast-visible");
    setTimeout(() => toast.remove(), 300);
  };

  const timer = setTimeout(dismiss, 5000);

  undoBtn.addEventListener("click", () => {
    clearTimeout(timer);
    onUndo();
    dismiss();
  });
}

// ---- Loading skeleton while a search is in progress ----
function renderSkeletonResults() {
  const resultsList = document.getElementById("resultsList");
  resultsList.innerHTML = "";
  for (let i = 0; i < 4; i++) {
    const li = document.createElement("li");
    li.className = "skeleton-card";
    li.innerHTML = `
      <div class="skeleton-line skeleton-title"></div>
      <div class="skeleton-line skeleton-short"></div>
      <div class="skeleton-line skeleton-short"></div>
    `;
    resultsList.appendChild(li);
  }
}

// ---- Empty state when a search returns zero results ----
function renderEmptyState() {
  const resultsList = document.getElementById("resultsList");
  resultsList.innerHTML = `
    <li class="empty-state-card">
      <div class="empty-state-icon">🔍</div>
      <div class="empty-state-title">Nothing found nearby</div>
      <div class="empty-state-text">Try a larger radius, a different category, or search another area.</div>
    </li>
  `;
}

// ---- Error state when every mirror fails ----
function renderErrorState() {
  const resultsList = document.getElementById("resultsList");
  resultsList.innerHTML = `
    <li class="empty-state-card">
      <div class="empty-state-icon">⚠️</div>
      <div class="empty-state-title">Couldn't load results</div>
      <div class="empty-state-text">The map data service may be busy. Try again, or pick a smaller radius.</div>
      <button id="retrySearchBtn" type="button" class="btn btn-accent" style="margin-top:12px;">🔄 Try Again</button>
    </li>
  `;

  const retryBtn = document.getElementById("retrySearchBtn");
  if (retryBtn) {
    retryBtn.addEventListener("click", () => {
      if (userLocation) findNearbyRestaurants(userLocation);
    });
  }
}

function getDistanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function getWalkingTime(distanceKm) {
  const walkingSpeedKmh = 5;
  const hours = distanceKm / walkingSpeedKmh;
  const minutes = Math.round(hours * 60);

  if (minutes < 1) return "less than a minute walk";
  if (minutes === 1) return "1 min walk";
  if (minutes < 60) return `${minutes} min walk`;

  const wholeHours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes > 0
    ? `${wholeHours}h ${remainingMinutes}m walk`
    : `${wholeHours}h walk`;
}

function getAddress(tags) {
  const parts = [];
  if (tags["addr:housenumber"]) parts.push(tags["addr:housenumber"]);
  if (tags["addr:street"]) parts.push(tags["addr:street"]);
  if (tags["addr:city"]) parts.push(tags["addr:city"]);
  return parts.length > 0 ? parts.join(" ") : null;
}

function getShareUrl(place) {
  const url = new URL(window.location.href);
  url.search = "";
  url.searchParams.set("lat", place.lat);
  url.searchParams.set("lon", place.lon);
  url.searchParams.set("id", place.id);
  url.searchParams.set("cats", [...selectedCategories].join(","));
  return url.toString();
}

async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    console.warn("Clipboard API failed:", error.message);
    return false;
  }
}

function getFavorites() {
  const stored = localStorage.getItem("restaurantFavorites");
  return stored ? JSON.parse(stored) : {};
}

function saveFavorites(favorites) {
  localStorage.setItem("restaurantFavorites", JSON.stringify(favorites));
}

function toggleFavorite(place) {
  const favorites = getFavorites();
  const name = place.tags.name || "This place";

  if (favorites[place.id]) {
    delete favorites[place.id];
    showToast(`Removed ${name} from favorites`, "info");
  } else {
    favorites[place.id] = place;
    showToast(`Added ${name} to favorites`, "success");
  }

  saveFavorites(favorites);
  renderFavorites();
  displayRestaurants(allRestaurants);
}

function saveFavoriteNote(placeId, noteText) {
  const favorites = getFavorites();
  if (favorites[placeId]) {
    favorites[placeId].userNote = noteText;
    saveFavorites(favorites);
    if (noteText) showToast("Note saved", "success");
  }
}

function renderFavorites() {
  const favoritesList = document.getElementById("favoritesList");
  const favorites = getFavorites();
  const favoriteArray = Object.values(favorites);

  favoritesList.innerHTML = "";

  if (favoriteArray.length === 0) {
    favoritesList.innerHTML = "<li style='background:none;color:#888;'>No favorites yet — click the star on any place to save it.</li>";
    return;
  }

  favoriteArray.forEach((r) => {
    const name = r.tags.name || "Unnamed Place";
    const cuisine = r.tags.cuisine || "";
    const hasNote = r.userNote && r.userNote.trim().length > 0;

    const li = document.createElement("li");
    li.innerHTML = `
      <button class="favorite-btn" title="Remove from favorites">★</button>
      <strong>${name}</strong><br>
      <small>${cuisine}</small>
      ${hasNote ? `<span class="favorite-note-display">📝 ${r.userNote}</span>` : ""}
      <br><button class="note-btn" type="button">${hasNote ? "Edit note" : "📝 Add note"}</button>
      <textarea class="note-textarea" placeholder="e.g. try the noodles here" style="display:none;">${r.userNote || ""}</textarea>
    `;

    li.querySelector(".favorite-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      toggleFavorite(r);
    });

    const noteBtn = li.querySelector(".note-btn");
    const textarea = li.querySelector(".note-textarea");

    noteBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const isVisible = textarea.style.display !== "none";
      textarea.style.display = isVisible ? "none" : "block";
      if (!isVisible) textarea.focus();
    });

    textarea.addEventListener("click", (e) => e.stopPropagation());
    textarea.addEventListener("blur", () => {
      saveFavoriteNote(r.id, textarea.value.trim());
      renderFavorites();
    });

    li.addEventListener("click", () => {
      map.setView([r.lat, r.lon], 17);
    });

    favoritesList.appendChild(li);
  });
}

function clearAllFavorites() {
  saveFavorites({});
  renderFavorites();
  displayRestaurants(allRestaurants);
}

// ---- Export favorites as a downloadable CSV file ----
function csvEscape(value) {
  const str = String(value ?? "");
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function exportFavoritesAsCsv() {
  const favorites = Object.values(getFavorites());

  if (favorites.length === 0) {
    showToast("No favorites to export yet", "info");
    return;
  }

  const headers = ["Name", "Category", "Cuisine", "Note", "Latitude", "Longitude", "Google Maps Directions"];
  const rows = favorites.map((r) => {
    const categoryDef = getCategoryForPlace(r);
    const directionsUrl = `https://www.google.com/maps/dir/?api=1&destination=${r.lat},${r.lon}`;
    return [
      r.tags.name || "Unnamed Place",
      categoryDef.label,
      r.tags.cuisine || "",
      r.userNote || "",
      r.lat,
      r.lon,
      directionsUrl,
    ].map(csvEscape).join(",");
  });

  const csvContent = [headers.join(","), ...rows].join("\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = url;
  link.download = "my-favorite-places.csv";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  showToast(`Exported ${favorites.length} favorites`, "success");
}

// ---- Copy the current results list as plain text ----
function copyResultsListAsText() {
  const currentList = getFilteredRestaurants();

  if (currentList.length === 0) {
    showToast("Nothing to copy yet", "info");
    return;
  }

  const withDistance = currentList.map((r) => {
    const distance = userLocation ? getDistanceKm(userLocation[0], userLocation[1], r.lat, r.lon) : null;
    return { r, distance };
  });
  withDistance.sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0));

  const lines = withDistance.map(({ r, distance }, index) => {
    const name = r.tags.name || "Unnamed Place";
    const categoryDef = getCategoryForPlace(r);
    const distText = distance !== null ? ` — ${formatDistance(distance)} away` : "";
    return `${index + 1}. ${categoryDef.icon} ${name}${distText}`;
  });

  const text = lines.join("\n");

  copyToClipboard(text).then((success) => {
    showToast(success ? `Copied ${currentList.length} places to clipboard` : "Failed to copy", success ? "success" : "error");
  });
}

// ---- Recently viewed places ----
function getRecentlyViewed() {
  const stored = localStorage.getItem("recentlyViewed");
  return stored ? JSON.parse(stored) : [];
}

function addToRecentlyViewed(place) {
  let recent = getRecentlyViewed();
  recent = recent.filter((p) => p.id !== place.id); // dedupe, move to top
  recent.unshift(place);
  recent = recent.slice(0, 10); // cap at 10
  localStorage.setItem("recentlyViewed", JSON.stringify(recent));
  renderRecentlyViewed();
}

function renderRecentlyViewed() {
  const recentList = document.getElementById("recentList");
  const recent = getRecentlyViewed();

  recentList.innerHTML = "";

  if (recent.length === 0) {
    recentList.innerHTML = "<li style='background:none;color:#888;cursor:default;'>Places you open will show up here.</li>";
    return;
  }

  recent.forEach((r) => {
    const name = r.tags.name || "Unnamed Place";
    const categoryDef = getCategoryForPlace(r);

    const li = document.createElement("li");
    li.textContent = `${categoryDef.icon} ${name}`;

    li.addEventListener("click", () => {
      map.setView([r.lat, r.lon], 17);
    });

    recentList.appendChild(li);
  });
}

// ---- Cache identical searches for a short time to avoid redundant API calls ----
const searchCache = new Map();
const CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes

function getSearchCacheKey(lat, lng, radius, categoryIds) {
  return `${lat.toFixed(4)},${lng.toFixed(4)},${radius},${[...categoryIds].sort().join("|")}`;
}

async function findNearbyRestaurants(location) {
  const [lat, lng] = location;
  const categoryDefs = getSelectedCategoryDefs();

  if (categoryDefs.length === 0) {
    showStatus("Pick at least one category to search.", true);
    showToast("Pick at least one category to search.", "error");
    return;
  }

  const cacheKey = getSearchCacheKey(lat, lng, currentRadius, selectedCategories);
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    allRestaurants = cached.elements;
    populateCuisineFilter(cached.elements);
    if (cached.elements.length === 0) {
      showStatus("Nothing found nearby. Try a different area or larger radius.", false);
      renderEmptyState();
    } else {
      showStatus(`Found ${cached.elements.length} places nearby.`, false);
      applyFiltersAndDisplay();
    }
    return;
  }

  const timeoutSeconds = currentRadius >= 3000 ? 50 : 25;
  if (currentRadius >= 3000) {
    showStatus("Large search area — this may take up to a minute...", false);
  } else {
    showStatus("Searching nearby...", false);
  }

  renderSkeletonResults();

  const query = buildOverpassQuery(categoryDefs, currentRadius, lat, lng, timeoutSeconds);

  const mirrors = [
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://overpass.openstreetmap.ru/api/interpreter",
  ];

  for (const mirror of mirrors) {
    const url = mirror + "?data=" + encodeURIComponent(query);
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Status ${response.status}`);
      const data = await response.json();

      searchCache.set(cacheKey, { elements: data.elements, timestamp: Date.now() });

      if (data.elements.length === 0) {
        showStatus("Nothing found nearby. Try a different area or larger radius.", false);
        renderEmptyState();
        showToast("Nothing found nearby", "info");
      } else {
        showStatus(`Found ${data.elements.length} places nearby.`, false);
        showToast(`Found ${data.elements.length} places nearby`, "success");
      }

      allRestaurants = data.elements;
      populateCuisineFilter(data.elements);
      if (data.elements.length > 0) applyFiltersAndDisplay();
      return;
    } catch (error) {
      console.warn(`Mirror failed (${mirror}):`, error.message);
    }
  }

  showStatus("Couldn't load results right now — try a smaller radius or refresh.", true);
  showToast("Couldn't load results — try refreshing", "error");
  renderErrorState();
}

function populateCuisineFilter(restaurants) {
  const cuisineFilter = document.getElementById("cuisineFilter");

  if (!anySelectedHasFood()) {
    cuisineFilter.style.display = "none";
    cuisineFilter.innerHTML = '<option value="">All Cuisines</option>';
    return;
  }

  cuisineFilter.style.display = "";
  cuisineFilter.innerHTML = '<option value="">All Cuisines</option>';

  const cuisines = new Set();
  restaurants.forEach((r) => {
    if (r.tags.cuisine) {
      r.tags.cuisine.split(";").forEach((c) => cuisines.add(c.trim()));
    }
  });

  [...cuisines].sort().forEach((cuisine) => {
    const option = document.createElement("option");
    option.value = cuisine;
    option.textContent = cuisine;
    cuisineFilter.appendChild(option);
  });
}

function getOpenStatus(openingHours) {
  if (!openingHours) return { label: "Hours unknown", isOpen: null };
  if (openingHours.toLowerCase().includes("24/7")) return { label: "Open now (24/7)", isOpen: true };

  const days = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
  const now = new Date();
  const today = days[now.getDay()];
  const currentMinutes = now.getHours() * 60 + now.getMinutes();

  const rules = openingHours.split(";").map((r) => r.trim());

  for (const rule of rules) {
    const match = rule.match(/([A-Za-z,\-]+)\s+(\d{2}:\d{2})-(\d{2}:\d{2})/);
    if (!match) continue;

    const [, dayPart, startStr, endStr] = match;
    const appliesToday = dayPartIncludesDay(dayPart, today, days);
    if (!appliesToday) continue;

    const [startH, startM] = startStr.split(":").map(Number);
    const [endH, endM] = endStr.split(":").map(Number);
    const startMinutes = startH * 60 + startM;
    const endMinutes = endH * 60 + endM;

    if (currentMinutes >= startMinutes && currentMinutes <= endMinutes) {
      return { label: `Open now (until ${endStr})`, isOpen: true };
    } else {
      return { label: `Closed (opens ${startStr})`, isOpen: false };
    }
  }

  return { label: "Hours unknown", isOpen: null };
}

function dayPartIncludesDay(dayPart, today, days) {
  if (dayPart.includes(",")) {
    return dayPart.split(",").includes(today);
  }
  if (dayPart.includes("-")) {
    const [start, end] = dayPart.split("-");
    const startIdx = days.indexOf(start);
    const endIdx = days.indexOf(end);
    const todayIdx = days.indexOf(today);
    if (startIdx === -1 || endIdx === -1) return false;
    if (startIdx <= endIdx) {
      return todayIdx >= startIdx && todayIdx <= endIdx;
    } else {
      return todayIdx >= startIdx || todayIdx <= endIdx;
    }
  }
  return dayPart === today;
}

function createCategoryIcon(categoryDef) {
  return L.divIcon({
    className: "category-marker",
    html: `<div class="category-marker-inner" style="background:${categoryDef.color}"><span class="category-marker-icon">${categoryDef.icon}</span></div>`,
    iconSize: [32, 32],
    iconAnchor: [16, 32],
    popupAnchor: [0, -32],
  });
}

// ---- Compare up to 3 places side-by-side ----
const compareSelection = new Map(); // id -> place object
const MAX_COMPARE = 3;

function toggleCompareSelection(place, isSelected, checkboxEl) {
  if (isSelected) {
    if (compareSelection.size >= MAX_COMPARE) {
      showToast(`You can compare up to ${MAX_COMPARE} places at once`, "error");
      if (checkboxEl) checkboxEl.checked = false;
      return;
    }
    compareSelection.set(place.id, place);
  } else {
    compareSelection.delete(place.id);
  }
  renderCompareBar();
}

function renderCompareBar() {
  let bar = document.getElementById("compareBar");

  if (compareSelection.size < 2) {
    if (bar) bar.remove();
    return;
  }

  if (!bar) {
    bar = document.createElement("div");
    bar.id = "compareBar";
    document.body.appendChild(bar);
  }

  const names = [...compareSelection.values()].map((p) => p.tags.name || "Unnamed Place").join(", ");
  bar.innerHTML = `
    <span>Comparing ${compareSelection.size}: ${names}</span>
    <button id="openCompareBtn" type="button" class="btn btn-accent">Compare →</button>
    <button id="clearCompareBtn" type="button" class="text-btn">Clear</button>
  `;

  document.getElementById("openCompareBtn").addEventListener("click", openCompareModal);
  document.getElementById("clearCompareBtn").addEventListener("click", () => {
    compareSelection.clear();
    document.querySelectorAll(".compare-input:checked").forEach((cb) => (cb.checked = false));
    renderCompareBar();
  });
}

function openCompareModal() {
  let modal = document.getElementById("compareModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "compareModal";
    document.body.appendChild(modal);
  }

  const places = [...compareSelection.values()];

  const rows = [
    { label: "Category", get: (p) => getCategoryForPlace(p).label },
    { label: "Cuisine", get: (p) => p.tags.cuisine || "—" },
    { label: "Distance", get: (p) => (userLocation ? formatDistance(getDistanceKm(userLocation[0], userLocation[1], p.lat, p.lon)) : "—") },
    { label: "Hours", get: (p) => getOpenStatus(p.tags.opening_hours).label },
    { label: "Address", get: (p) => getAddress(p.tags) || "—" },
    { label: "Phone", get: (p) => p.tags.phone || p.tags["contact:phone"] || "—" },
    { label: "Wheelchair access", get: (p) => (p.tags.wheelchair === "yes" ? "✓ Yes" : "—") },
    { label: "Vegetarian options", get: (p) => (p.tags["diet:vegetarian"] === "yes" ? "✓ Yes" : "—") },
    { label: "Outdoor seating", get: (p) => (p.tags.outdoor_seating === "yes" ? "✓ Yes" : "—") },
  ];

  const headerCells = places.map((p) => `<th>${p.tags.name || "Unnamed Place"}</th>`).join("");
  const bodyRows = rows.map((row) => {
    const cells = places.map((p) => `<td>${row.get(p)}</td>`).join("");
    return `<tr><td class="compare-row-label">${row.label}</td>${cells}</tr>`;
  }).join("");

  modal.innerHTML = `
    <div class="compare-modal-backdrop"></div>
    <div class="compare-modal-content">
      <div class="compare-modal-header">
        <h2>Compare Places</h2>
        <button id="closeCompareBtn" type="button" class="text-btn">✕ Close</button>
      </div>
      <div class="compare-table-wrapper">
        <table class="compare-table">
          <thead><tr><th></th>${headerCells}</tr></thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </div>
    </div>
  `;

  modal.querySelector(".compare-modal-backdrop").addEventListener("click", closeCompareModal);
  modal.querySelector("#closeCompareBtn").addEventListener("click", closeCompareModal);
  modal.hidden = false;
}

function closeCompareModal() {
  const modal = document.getElementById("compareModal");
  if (modal) modal.hidden = true;
}

function displayRestaurants(restaurants) {
  const resultsList = document.getElementById("resultsList");
  resultsList.innerHTML = "";
  markerClusterGroup.clearLayers();

  const favorites = getFavorites();

  const withDistance = restaurants.map((r) => {
    const distance = userLocation
      ? getDistanceKm(userLocation[0], userLocation[1], r.lat, r.lon)
      : null;
    return { ...r, distance };
  });

  const sorted = [...withDistance].sort((a, b) => {
    if (currentSort === "name-asc") {
      const nameA = (a.tags.name || "Unnamed Place").toLowerCase();
      const nameB = (b.tags.name || "Unnamed Place").toLowerCase();
      return nameA.localeCompare(nameB);
    }
    if (currentSort === "name-desc") {
      const nameA = (a.tags.name || "Unnamed Place").toLowerCase();
      const nameB = (b.tags.name || "Unnamed Place").toLowerCase();
      return nameB.localeCompare(nameA);
    }
    if (a.distance === null || b.distance === null) return 0;
    return a.distance - b.distance;
  });

  sorted.forEach((r) => {
    const categoryDef = getCategoryForPlace(r);
    const name = r.tags.name || "Unnamed Place";
    const status = getOpenStatus(r.tags.opening_hours);
    const isFavorited = !!favorites[r.id];
    const walkingTime = r.distance !== null ? getWalkingTime(r.distance) : "";
    const distanceLabel = r.distance !== null ? `${formatDistance(r.distance)} away (${walkingTime})` : "";
    const address = getAddress(r.tags);
    const phone = r.tags.phone || r.tags["contact:phone"] || null;

    const typeCuisineLine = categoryDef.hasFood && r.tags.cuisine
      ? `${categoryDef.icon} ${categoryDef.label} · ${r.tags.cuisine}`
      : `${categoryDef.icon} ${categoryDef.label}`;

    const extras = [];
    if (categoryDef.hasFood) {
      if (r.tags["diet:vegetarian"] === "yes") extras.push("Vegetarian options");
      if (r.tags["diet:vegan"] === "yes") extras.push("Vegan options");
      if (r.tags.outdoor_seating === "yes") extras.push("Outdoor seating");
    }
    if (r.tags.wheelchair === "yes") extras.push("Wheelchair accessible");
    const extrasLabel = extras.length > 0 ? extras.join(" · ") : null;

    const googleSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(name + " reviews")}`;
    const directionsUrl = `https://www.openstreetmap.org/directions?to=${r.lat}%2C${r.lon}`;

    const marker = L.marker([r.lat, r.lon], { icon: createCategoryIcon(categoryDef) });
    marker.bindPopup(`
      <strong>${name}</strong><br>
      ${typeCuisineLine}<br>
      <em>${status.label}</em><br>
      ${distanceLabel}<br>
      ${address ? address + "<br>" : ""}
      ${phone ? phone + "<br>" : ""}
      ${extrasLabel ? extrasLabel + "<br>" : ""}
      <a href="${directionsUrl}" target="_blank" rel="noopener">Get Directions</a>
      &nbsp;·&nbsp;
      <a href="#" onclick="window.showRouteById('${r.id}'); return false;">🧭 Show Route</a><br>
      <a href="${googleSearchUrl}" target="_blank" rel="noopener">Search reviews on Google</a>
    `);
    markerClusterGroup.addLayer(marker);

    const li = document.createElement("li");
    li.setAttribute("tabindex", "0");
    li.setAttribute("role", "button");
    li.setAttribute("aria-label", `${name}, ${typeCuisineLine}, ${status.label}, ${distanceLabel}`);
    const statusClass = status.isOpen === true ? "open" : status.isOpen === false ? "closed" : "unknown";
    const isComparing = compareSelection.has(r.id);
    li.innerHTML = `
      <button class="favorite-btn" title="${isFavorited ? 'Remove from' : 'Add to'} favorites">${isFavorited ? '★' : '☆'}</button>
      <label class="compare-checkbox" title="Add to comparison">
        <input type="checkbox" class="compare-input" ${isComparing ? "checked" : ""}> Compare
      </label>
      <strong>${name}</strong><br>
      <small>${typeCuisineLine}</small><br>
      <small class="status ${statusClass}">${status.label}</small><br>
      <small class="distance">${distanceLabel}</small>
      ${address ? `<br><small class="address">${address}</small>` : ""}
      ${phone ? `<br><small class="phone">${phone}</small>` : ""}
      ${extrasLabel ? `<br><small class="extras">${extrasLabel}</small>` : ""}
      <div class="card-actions">
        <a class="directions-link" href="${directionsUrl}" target="_blank" rel="noopener">Get Directions →</a>
        <button class="route-btn" type="button" title="Draw the walking route on this map">🧭 Show Route</button>
        <a class="review-link" href="${googleSearchUrl}" target="_blank" rel="noopener">Search Reviews →</a>
        <button class="share-btn" title="Copy link to this place">🔗 Share</button>
      </div>
    `;

    li.querySelector(".favorite-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      toggleFavorite(r);
    });

    li.querySelector(".compare-input").addEventListener("click", (e) => {
      e.stopPropagation();
    });

    li.querySelector(".compare-input").addEventListener("change", (e) => {
      toggleCompareSelection(r, e.target.checked, e.target);
    });

    li.querySelector(".review-link").addEventListener("click", (e) => {
      e.stopPropagation();
    });

    li.querySelector(".route-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      showWalkingRoute(r);
    });

    li.querySelector(".share-btn").addEventListener("click", async (e) => {
      e.stopPropagation();
      const shareBtn = e.target;
      const shareUrl = getShareUrl(r);
      const success = await copyToClipboard(shareUrl);
      shareBtn.textContent = success ? "✓ Copied!" : "Failed to copy";
      setTimeout(() => {
        shareBtn.textContent = "🔗 Share";
      }, 2000);
    });

    const openThisRestaurant = () => {
      map.setView([r.lat, r.lon], 17);
      marker.openPopup();
      addToRecentlyViewed(r);
    };

    li.addEventListener("click", openThisRestaurant);
    li.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openThisRestaurant();
      }
    });

    resultsList.appendChild(li);
  });
}

// ---- Analysis dashboard ----
const analysisToggleBtn = document.getElementById("analysisToggleBtn");
const analysisView = document.getElementById("analysisView");
const mainView = document.querySelector("main");

analysisToggleBtn.addEventListener("click", () => {
  const isAnalysisOpen = !analysisView.hidden;

  if (isAnalysisOpen) {
    analysisView.hidden = true;
    mainView.hidden = false;
    analysisToggleBtn.classList.remove("active");
  } else {
    analysisView.hidden = false;
    mainView.hidden = true;
    analysisToggleBtn.classList.add("active");
    renderAnalysisSummary();
    renderAnalysisRecommendations();
  }
});

const prefVegetarian = document.getElementById("prefVegetarian");
const prefVegan = document.getElementById("prefVegan");
const prefOutdoor = document.getElementById("prefOutdoor");
const prefWheelchair = document.getElementById("prefWheelchair");
const prefOpenNow = document.getElementById("prefOpenNow");
const foodPrefsGroup = document.getElementById("foodPrefsGroup");

[prefVegetarian, prefVegan, prefOutdoor, prefWheelchair, prefOpenNow].forEach((el) => {
  el.addEventListener("change", renderAnalysisRecommendations);
});

function scoreRestaurant(r) {
  const checks = [];
  const categoryDef = getCategoryForPlace(r);

  if (categoryDef.hasFood && prefVegetarian.checked) {
    checks.push({ label: "Vegetarian options", met: r.tags["diet:vegetarian"] === "yes" });
  }
  if (categoryDef.hasFood && prefVegan.checked) {
    checks.push({ label: "Vegan options", met: r.tags["diet:vegan"] === "yes" });
  }
  if (categoryDef.hasFood && prefOutdoor.checked) {
    checks.push({ label: "Outdoor seating", met: r.tags.outdoor_seating === "yes" });
  }
  if (prefWheelchair.checked) {
    checks.push({ label: "Wheelchair accessible", met: r.tags.wheelchair === "yes" });
  }
  if (prefOpenNow.checked) {
    const status = getOpenStatus(r.tags.opening_hours);
    checks.push({ label: "Open right now", met: status.isOpen === true });
  }

  return checks;
}

function computeSummaryStats(places) {
  let openCount = 0, closedCount = 0, unknownCount = 0;
  places.forEach((p) => {
    const isOpen = getOpenStatus(p.tags.opening_hours).isOpen;
    if (isOpen === true) openCount++;
    else if (isOpen === false) closedCount++;
    else unknownCount++;
  });

  const cuisineCounts = {};
  places.forEach((p) => {
    if (p.tags.cuisine) {
      p.tags.cuisine.split(";").forEach((c) => {
        const clean = c.trim();
        cuisineCounts[clean] = (cuisineCounts[clean] || 0) + 1;
      });
    }
  });
  const topCuisines = Object.entries(cuisineCounts).sort((a, b) => b[1] - a[1]).slice(0, 5);

  const categoryCounts = {};
  places.forEach((p) => {
    const cat = getCategoryForPlace(p);
    categoryCounts[cat.id] = (categoryCounts[cat.id] || 0) + 1;
  });

  const withDistance = userLocation
    ? places.map((p) => getDistanceKm(userLocation[0], userLocation[1], p.lat, p.lon))
    : [];
  const avgDistance = withDistance.length > 0
    ? withDistance.reduce((sum, d) => sum + d, 0) / withDistance.length
    : null;

  return { total: places.length, openCount, closedCount, unknownCount, topCuisines, categoryCounts, avgDistance };
}

function renderAnalysisSummary() {
  const analysisSummary = document.getElementById("analysisSummary");
  const analysisTitle = document.getElementById("analysisTitle");
  const categoryDefs = getSelectedCategoryDefs();

  analysisTitle.textContent = categoryDefs.length === 1
    ? `${categoryDefs[0].icon} ${categoryDefs[0].label} Analytics`
    : `Analytics — ${categoryDefs.length} categories`;

  const stats = computeSummaryStats(allRestaurants);

  const statusColors = { open: "#43e97b", closed: "#fa709a", unknown: "#cccccc" };
  const statusEntries = [
    ["open", stats.openCount, "Open"],
    ["closed", stats.closedCount, "Closed"],
    ["unknown", stats.unknownCount, "Unknown"],
  ].filter(([, count]) => count > 0);

  let donutGradient = "";
  let cumulativePercent = 0;
  const legendHtml = statusEntries.map(([key, count, label]) => {
    const percent = stats.total > 0 ? (count / stats.total) * 100 : 0;
    const color = statusColors[key];
    donutGradient += `${color} ${cumulativePercent}% ${cumulativePercent + percent}%, `;
    cumulativePercent += percent;
    return `<div><span class="legend-dot" style="background:${color}"></span>${label}: ${count}</div>`;
  }).join("");
  donutGradient = donutGradient.slice(0, -2) || "#ccc 0% 100%";

  const maxCuisineCount = stats.topCuisines.length > 0 ? stats.topCuisines[0][1] : 1;
  const cuisineBarsHtml = stats.topCuisines.length > 0
    ? stats.topCuisines.map(([name, count]) => `
        <div class="cuisine-bar-row">
          <div class="cuisine-bar-name">${name}</div>
          <div class="cuisine-bar-track">
            <div class="cuisine-bar-fill" style="width:${(count / maxCuisineCount) * 100}%"></div>
          </div>
          <div class="cuisine-bar-count">${count}</div>
        </div>
      `).join("")
    : "<p style='color:#888; font-size:13px;'>No cuisine data tagged nearby.</p>";

  const rightCardTitle = categoryDefs.length > 1 ? "Places by Category" : "Top Cuisines Nearby";
  const rightCardBody = categoryDefs.length > 1
    ? Object.entries(stats.categoryCounts).map(([id, count]) => {
        const cat = getCategoryById(id);
        const max = Math.max(...Object.values(stats.categoryCounts));
        return `
          <div class="cuisine-bar-row">
            <div class="cuisine-bar-name">${cat.icon} ${cat.label}</div>
            <div class="cuisine-bar-track">
              <div class="cuisine-bar-fill" style="width:${(count / max) * 100}%; background:${cat.color}"></div>
            </div>
            <div class="cuisine-bar-count">${count}</div>
          </div>
        `;
      }).join("")
    : cuisineBarsHtml;

  analysisSummary.innerHTML = `
    <div class="summary-stats">
      <div class="stat-box"><span class="stat-icon">📍</span><span class="stat-number">${stats.total}</span><span class="stat-label">Total places</span></div>
      <div class="stat-box"><span class="stat-icon">🟢</span><span class="stat-number">${stats.openCount}</span><span class="stat-label">Open now</span></div>
      <div class="stat-box"><span class="stat-icon">🔴</span><span class="stat-number">${stats.closedCount}</span><span class="stat-label">Closed</span></div>
      <div class="stat-box"><span class="stat-icon">⚪</span><span class="stat-number">${stats.unknownCount}</span><span class="stat-label">Hours unknown</span></div>
      ${stats.avgDistance ? `<div class="stat-box"><span class="stat-icon">🚶</span><span class="stat-number">${distanceUnit === "mi" ? (stats.avgDistance * 0.621371).toFixed(2) : stats.avgDistance.toFixed(2)}</span><span class="stat-label">Avg. ${distanceUnit} away</span></div>` : ""}
    </div>

    <div class="charts-row">
      <div class="chart-card">
        <div class="chart-card-title">Open / Closed Right Now</div>
        <div class="donut-wrapper">
          <div style="position:relative;">
            <div class="donut-chart" style="background: conic-gradient(${donutGradient});"></div>
            <div class="donut-center-label">${stats.total}<span>places</span></div>
          </div>
          <div class="donut-legend">${legendHtml}</div>
        </div>
      </div>

      <div class="chart-card">
        <div class="chart-card-title">${rightCardTitle}</div>
        ${rightCardBody}
      </div>
    </div>
  `;
}

function renderAnalysisRecommendations() {
  const analysisResults = document.getElementById("analysisResults");
  analysisResults.innerHTML = "";

  if (allRestaurants.length === 0) {
    analysisResults.innerHTML = "<p style='color:#888;'>Nothing loaded yet — search an area first.</p>";
    return;
  }

  const anyPreferenceSelected = [prefVegetarian, prefVegan, prefOutdoor, prefWheelchair, prefOpenNow]
    .some((el) => el.checked);

  if (!anyPreferenceSelected) {
    analysisResults.innerHTML = "<p style='color:#888; margin-top:10px;'>Select a preference above to get personalized recommendations.</p>";
    return;
  }

  const scored = allRestaurants.map((r) => {
    const checks = scoreRestaurant(r);
    const metCount = checks.filter((c) => c.met).length;
    const distance = userLocation ? getDistanceKm(userLocation[0], userLocation[1], r.lat, r.lon) : null;
    return { restaurant: r, checks, metCount, totalChecks: checks.length, distance };
  });

  scored.sort((a, b) => {
    if (b.metCount !== a.metCount) return b.metCount - a.metCount;
    if (a.distance === null || b.distance === null) return 0;
    return a.distance - b.distance;
  });

  const perfectMatches = scored.filter((s) => s.metCount === s.totalChecks && s.totalChecks > 0);
  const partialMatches = scored.filter((s) => s.metCount > 0 && s.metCount < s.totalChecks);
  const noMatches = scored.filter((s) => s.metCount === 0);

  function renderCard({ restaurant, checks, metCount, totalChecks, distance }) {
    const name = restaurant.tags.name || "Unnamed Place";
    const isGreatMatch = metCount === totalChecks;
    const cardClass = isGreatMatch ? "great-match" : metCount > 0 ? "partial-match" : "";
    const scoreClass = isGreatMatch ? "great" : "partial";

    const reasonsHtml = checks.map((c) =>
      `<span class="${c.met ? 'yes' : 'no'}">${c.met ? '✓' : '✗'} ${c.label}</span>`
    ).join(" &nbsp; ");

    const card = document.createElement("div");
    card.className = `analysis-card ${cardClass}`;
    card.innerHTML = `
      <strong>${name}</strong>
      <span class="match-score ${scoreClass}">${metCount}/${totalChecks} preferences matched</span><br>
      ${distance !== null ? `<small>${formatDistance(distance)} away (${getWalkingTime(distance)})</small><br>` : ""}
      <div class="match-reasons">${reasonsHtml}</div>
    `;
    return card;
  }

  if (perfectMatches.length > 0) {
    const top = perfectMatches[0];
    const topDiv = document.createElement("div");
    topDiv.className = "top-pick-card";
    topDiv.innerHTML = `
      <span class="badge">⭐ Top Pick — matches everything you want</span>
      <strong>${top.restaurant.tags.name || "Unnamed Place"}</strong><br>
      ${top.distance !== null ? `${formatDistance(top.distance)} away (${getWalkingTime(top.distance)})` : ""}
    `;
    analysisResults.appendChild(topDiv);
  }

  if (perfectMatches.length > 0) {
    const title = document.createElement("div");
    title.className = "result-group-title";
    title.textContent = `Perfect Matches (${perfectMatches.length})`;
    analysisResults.appendChild(title);
    perfectMatches.forEach((s) => analysisResults.appendChild(renderCard(s)));
  }

  if (partialMatches.length > 0) {
    const title = document.createElement("div");
    title.className = "result-group-title";
    title.textContent = `Partial Matches (${partialMatches.length})`;
    analysisResults.appendChild(title);
    partialMatches.forEach((s) => analysisResults.appendChild(renderCard(s)));
  }

  if (perfectMatches.length === 0 && partialMatches.length === 0) {
    analysisResults.innerHTML += `<p style='color:#888; margin-top:10px;'>None of the ${noMatches.length} nearby places match your selected preferences based on available data.</p>`;
  }
}

// ---- Search term history (what people typed, not the places found) ----
function getSearchHistory() {
  const stored = localStorage.getItem("searchTermHistory");
  return stored ? JSON.parse(stored) : [];
}

function addToSearchHistory(term) {
  let history = getSearchHistory();
  history = history.filter((t) => t.toLowerCase() !== term.toLowerCase());
  history.unshift(term);
  history = history.slice(0, 8);
  localStorage.setItem("searchTermHistory", JSON.stringify(history));
}

async function searchLocation(placeName) {
  showStatus(`Looking up "${placeName}"...`, false);

  const url = "https://nominatim.openstreetmap.org/search?format=json&limit=1&q=" + encodeURIComponent(placeName);

  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Status ${response.status}`);
    const results = await response.json();

    if (results.length === 0) {
      showStatus(`Couldn't find "${placeName}". Try a different search.`, true);
      return;
    }

    addToSearchHistory(placeName);

    const newLocation = [parseFloat(results[0].lat), parseFloat(results[0].lon)];
    userLocation = newLocation;
    map.setView(newLocation, 14);
    findNearbyRestaurants(newLocation);
  } catch (error) {
    showStatus("Search failed. Please try again.", true);
    console.error("Geocoding error:", error);
  }
}

function debounce(func, delay) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => func(...args), delay);
  };
}

const suggestionsList = document.getElementById("suggestionsList");

async function fetchSuggestions(query) {
  if (query.length < 3) {
    suggestionsList.classList.remove("visible");
    suggestionsList.innerHTML = "";
    return;
  }

  const url = "https://nominatim.openstreetmap.org/search?format=json&limit=5&q=" + encodeURIComponent(query);

  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Status ${response.status}`);
    const results = await response.json();

    suggestionsList.innerHTML = "";

    if (results.length === 0) {
      suggestionsList.classList.remove("visible");
      return;
    }

    results.forEach((place) => {
      const li = document.createElement("li");
      li.textContent = place.display_name;

      li.addEventListener("click", () => {
        searchInput.value = place.display_name;
        suggestionsList.classList.remove("visible");

        const newLocation = [parseFloat(place.lat), parseFloat(place.lon)];
        userLocation = newLocation;
        map.setView(newLocation, 14);
        findNearbyRestaurants(newLocation);
      });

      suggestionsList.appendChild(li);
    });

    suggestionsList.classList.add("visible");
  } catch (error) {
    console.warn("Suggestion fetch failed:", error.message);
  }
}

let activeSuggestionIndex = -1;

function updateSuggestionHighlight() {
  const items = suggestionsList.querySelectorAll("li");
  items.forEach((item, i) => {
    item.setAttribute("aria-selected", i === activeSuggestionIndex ? "true" : "false");
  });
  if (activeSuggestionIndex >= 0 && items[activeSuggestionIndex]) {
    items[activeSuggestionIndex].scrollIntoView({ block: "nearest" });
  }
}

const debouncedFetchSuggestions = debounce(fetchSuggestions, 400);

const searchInput = document.getElementById("searchInput");
const searchBtn = document.getElementById("searchBtn");
const cuisineFilter = document.getElementById("cuisineFilter");
const radiusFilter = document.getElementById("radiusFilter");
const sortFilter = document.getElementById("sortFilter");
const locateBtn = document.getElementById("locateBtn");
const darkModeBtn = document.getElementById("darkModeBtn");

// "/" jumps to the search box, like GitHub and many other sites — unless
// the person is already typing somewhere else
document.addEventListener("keydown", (event) => {
  if (event.key !== "/") return;
  const activeTag = document.activeElement.tagName;
  const isTyping = activeTag === "INPUT" || activeTag === "TEXTAREA" || document.activeElement.isContentEditable;
  if (isTyping) return;
  event.preventDefault();
  searchInput.focus();
});

// Restore saved radius/sort selections into the actual dropdowns
radiusFilter.value = String(currentRadius);
sortFilter.value = currentSort;

// ---- Multi-category picker ----
const categoryToggleBtn = document.getElementById("categoryToggleBtn");
const categoryPanel = document.getElementById("categoryPanel");
const categoryCheckboxes = document.getElementById("categoryCheckboxes");
const categorySelectAllBtn = document.getElementById("categorySelectAllBtn");
const categoryClearBtn = document.getElementById("categoryClearBtn");

CATEGORIES.forEach((cat) => {
  const label = document.createElement("label");

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.value = cat.id;
  checkbox.checked = selectedCategories.has(cat.id);

  const textSpan = document.createElement("span");
  textSpan.className = "category-checkbox-text";
  textSpan.textContent = cat.icon + " " + cat.label;

  checkbox.addEventListener("change", (e) => {
    if (e.target.checked) {
      selectedCategories.add(cat.id);
    } else {
      selectedCategories.delete(cat.id);
    }
    updateCategoryButtonLabel();
    updateFoodPrefsVisibility();
    savePreferences();
  });

  label.appendChild(checkbox);
  label.appendChild(textSpan);
  categoryCheckboxes.appendChild(label);
});

function updateCategoryButtonLabel() {
  const count = selectedCategories.size;
  if (count === 0) {
    categoryToggleBtn.textContent = "🏷️ Categories";
  } else if (count === 1) {
    const cat = getCategoryById([...selectedCategories][0]);
    categoryToggleBtn.textContent = `${cat.icon} ${cat.label}`;
  } else {
    categoryToggleBtn.textContent = `🏷️ Categories (${count})`;
  }
}
updateCategoryButtonLabel();

categoryToggleBtn.addEventListener("click", () => {
  const wasOpen = !categoryPanel.hidden;
  categoryPanel.hidden = wasOpen;
  categoryToggleBtn.setAttribute("aria-expanded", String(!wasOpen));
  if (wasOpen) debouncedApplyCategorySelection(); // panel just closed via the button — re-search
});

document.addEventListener("click", (event) => {
  const isPanelOpen = !categoryPanel.hidden;
  const clickedOutside = !document.getElementById("categoryWrapper").contains(event.target);
  if (isPanelOpen && clickedOutside) {
    categoryPanel.hidden = true;
    categoryToggleBtn.setAttribute("aria-expanded", "false");
    debouncedApplyCategorySelection(); // panel just closed via outside click — re-search
  }
});

categorySelectAllBtn.addEventListener("click", () => {
  CATEGORIES.forEach((cat) => selectedCategories.add(cat.id));
  categoryCheckboxes.querySelectorAll("input").forEach((cb) => (cb.checked = true));
  updateCategoryButtonLabel();
  updateFoodPrefsVisibility();
  savePreferences();
});

categoryClearBtn.addEventListener("click", () => {
  selectedCategories.clear();
  categoryCheckboxes.querySelectorAll("input").forEach((cb) => (cb.checked = false));
  updateCategoryButtonLabel();
  updateFoodPrefsVisibility();
  savePreferences();
});

// ---- Saved search presets (categories + radius bundled together) ----
const presetsToggleBtn = document.getElementById("presetsToggleBtn");
const presetsPanel = document.getElementById("presetsPanel");
const presetsList = document.getElementById("presetsList");
const presetNameInput = document.getElementById("presetNameInput");
const presetSaveBtn = document.getElementById("presetSaveBtn");

function getPresets() {
  const stored = localStorage.getItem("efPresets");
  return stored ? JSON.parse(stored) : [];
}

function savePresets(presets) {
  localStorage.setItem("efPresets", JSON.stringify(presets));
}

function renderPresets() {
  const presets = getPresets();
  presetsList.innerHTML = "";

  if (presets.length === 0) {
    presetsList.innerHTML = "<div class='no-presets-msg'>No saved presets yet.</div>";
    return;
  }

  presets.forEach((preset, index) => {
    const row = document.createElement("div");
    row.className = "preset-row";

    const applyBtn = document.createElement("button");
    applyBtn.className = "preset-apply-btn";
    applyBtn.type = "button";
    applyBtn.textContent = preset.name;
    applyBtn.addEventListener("click", () => applyPreset(preset));

    const deleteBtn = document.createElement("button");
    deleteBtn.className = "preset-delete-btn";
    deleteBtn.type = "button";
    deleteBtn.title = "Delete preset";
    deleteBtn.textContent = "✕";
    deleteBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const presets2 = getPresets();
      presets2.splice(index, 1);
      savePresets(presets2);
      renderPresets();
      showToast("Preset deleted", "info");
    });

    row.appendChild(applyBtn);
    row.appendChild(deleteBtn);
    presetsList.appendChild(row);
  });
}

function applyPreset(preset) {
  const validIds = preset.categories.filter((id) => getCategoryById(id));
  if (validIds.length === 0) return;

  selectedCategories = new Set(validIds);
  currentRadius = preset.radius;

  categoryCheckboxes.querySelectorAll("input").forEach((cb) => {
    cb.checked = selectedCategories.has(cb.value);
  });
  radiusFilter.value = String(currentRadius);
  updateCategoryButtonLabel();
  updateFoodPrefsVisibility();
  savePreferences();

  presetsPanel.hidden = true;
  presetsToggleBtn.setAttribute("aria-expanded", "false");

  if (userLocation) {
    findNearbyRestaurants(userLocation);
  }
  showToast(`Applied preset "${preset.name}"`, "success");
}

presetSaveBtn.addEventListener("click", () => {
  const name = presetNameInput.value.trim();
  if (!name) {
    showToast("Enter a name for this preset", "error");
    return;
  }
  if (selectedCategories.size === 0) {
    showToast("Pick at least one category first", "error");
    return;
  }

  const presets = getPresets();
  presets.push({ name, categories: [...selectedCategories], radius: currentRadius });
  savePresets(presets);
  renderPresets();
  presetNameInput.value = "";
  showToast(`Saved preset "${name}"`, "success");
});

presetsToggleBtn.addEventListener("click", () => {
  const isOpen = !presetsPanel.hidden;
  presetsPanel.hidden = isOpen;
  presetsToggleBtn.setAttribute("aria-expanded", String(!isOpen));
  if (!isOpen) renderPresets();
});

document.addEventListener("click", (event) => {
  if (!document.getElementById("presetsWrapper").contains(event.target)) {
    presetsPanel.hidden = true;
    presetsToggleBtn.setAttribute("aria-expanded", "false");
  }
});

renderPresets();

function applyCategorySelection() {
  if (userLocation) {
    findNearbyRestaurants(userLocation);
  }
}

// Debounced so rapidly toggling several categories/checkboxes before closing
// the panel only fires one search, not one per click.
const debouncedApplyCategorySelection = debounce(applyCategorySelection, 250);

function updateFoodPrefsVisibility() {
  if (!anySelectedHasFood()) {
    prefVegetarian.checked = false;
    prefVegan.checked = false;
    prefOutdoor.checked = false;
    foodPrefsGroup.classList.add("hidden-group");
  } else {
    foodPrefsGroup.classList.remove("hidden-group");
  }
}
updateFoodPrefsVisibility();

searchBtn.addEventListener("click", () => {
  const query = searchInput.value.trim();
  if (query) searchLocation(query);
});

searchInput.addEventListener("keydown", (event) => {
  const items = suggestionsList.querySelectorAll("li");

  if (event.key === "ArrowDown" && items.length > 0) {
    event.preventDefault();
    activeSuggestionIndex = (activeSuggestionIndex + 1) % items.length;
    updateSuggestionHighlight();
    return;
  }

  if (event.key === "ArrowUp" && items.length > 0) {
    event.preventDefault();
    activeSuggestionIndex = (activeSuggestionIndex - 1 + items.length) % items.length;
    updateSuggestionHighlight();
    return;
  }

  if (event.key === "Enter") {
    if (activeSuggestionIndex >= 0 && items[activeSuggestionIndex]) {
      items[activeSuggestionIndex].click();
      activeSuggestionIndex = -1;
      return;
    }
    const query = searchInput.value.trim();
    if (query) searchLocation(query);
    suggestionsList.classList.remove("visible");
  }

  if (event.key === "Escape") {
    suggestionsList.classList.remove("visible");
    activeSuggestionIndex = -1;
  }
});

searchInput.addEventListener("input", () => {
  activeSuggestionIndex = -1;
  debouncedFetchSuggestions(searchInput.value.trim());
});

// Show recent search terms when the box is empty and gets focus
searchInput.addEventListener("focus", () => {
  if (searchInput.value.trim().length > 0) return;

  const history = getSearchHistory();
  if (history.length === 0) return;

  suggestionsList.innerHTML = "";
  history.forEach((term) => {
    const li = document.createElement("li");
    li.textContent = `🕒 ${term}`;

    li.addEventListener("click", () => {
      searchInput.value = term;
      suggestionsList.classList.remove("visible");
      searchLocation(term);
    });

    suggestionsList.appendChild(li);
  });
  suggestionsList.classList.add("visible");
});

document.addEventListener("click", (event) => {
  if (!document.getElementById("searchWrapper").contains(event.target)) {
    suggestionsList.classList.remove("visible");
  }
});

// ---- Combined filtering: cuisine + phone + website all apply together ----
function getFilteredRestaurants() {
  let list = allRestaurants;

  const cuisineVal = cuisineFilter.value;
  if (cuisineVal) {
    list = list.filter((r) => {
      if (!r.tags.cuisine) return false;
      return r.tags.cuisine.split(";").map((c) => c.trim()).includes(cuisineVal);
    });
  }

  if (filterHasPhone.checked) {
    list = list.filter((r) => r.tags.phone || r.tags["contact:phone"]);
  }

  if (filterHasWebsite.checked) {
    list = list.filter((r) => r.tags.website || r.tags["contact:website"]);
  }

  return list;
}

function applyFiltersAndDisplay() {
  const filtered = getFilteredRestaurants();
  if (filtered.length === 0 && allRestaurants.length > 0) {
    const resultsList = document.getElementById("resultsList");
    resultsList.innerHTML = `
      <li class="empty-state-card">
        <div class="empty-state-icon">🔍</div>
        <div class="empty-state-title">No matches for these filters</div>
        <div class="empty-state-text">Try clearing the cuisine, phone, or website filter.</div>
      </li>
    `;
    markerClusterGroup.clearLayers();
  } else {
    displayRestaurants(filtered);
  }
}

cuisineFilter.addEventListener("change", applyFiltersAndDisplay);

const filterHasPhone = document.getElementById("filterHasPhone");
const filterHasWebsite = document.getElementById("filterHasWebsite");
filterHasPhone.addEventListener("change", applyFiltersAndDisplay);
filterHasWebsite.addEventListener("change", applyFiltersAndDisplay);

sortFilter.addEventListener("change", () => {
  currentSort = sortFilter.value;
  applyFiltersAndDisplay();
  savePreferences();
});

radiusFilter.addEventListener("change", () => {
  currentRadius = parseInt(radiusFilter.value, 10);
  savePreferences();
  if (userLocation) {
    findNearbyRestaurants(userLocation);
  }
});

locateBtn.addEventListener("click", () => {
  if (navigator.geolocation) {
    showStatus("Finding your location...", false);
    navigator.geolocation.getCurrentPosition(onLocationSuccess, onLocationError);
  }
});

const satelliteToggleBtn = document.getElementById("satelliteToggleBtn");
satelliteToggleBtn.addEventListener("click", () => {
  if (!map || !streetLayer || !satelliteLayer) return;

  isSatelliteView = !isSatelliteView;

  if (isSatelliteView) {
    map.removeLayer(streetLayer);
    map.addLayer(satelliteLayer);
    satelliteToggleBtn.textContent = "🗺️ Street Map";
  } else {
    map.removeLayer(satelliteLayer);
    map.addLayer(streetLayer);
    satelliteToggleBtn.textContent = "🛰️ Satellite";
  }
  satelliteToggleBtn.setAttribute("aria-pressed", String(isSatelliteView));
});

const unitToggleBtn = document.getElementById("unitToggleBtn");
unitToggleBtn.textContent = distanceUnit === "mi" ? "📏 mi" : "📏 km";

unitToggleBtn.addEventListener("click", () => {
  distanceUnit = distanceUnit === "km" ? "mi" : "km";
  localStorage.setItem("distanceUnit", distanceUnit);
  unitToggleBtn.textContent = distanceUnit === "mi" ? "📏 mi" : "📏 km";
  applyFiltersAndDisplay();
  showToast(`Switched to ${distanceUnit === "mi" ? "miles" : "kilometers"}`, "info");
});

const storedDarkModePref = localStorage.getItem("darkMode");
const systemPrefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
// Respect the person's explicit choice if they've made one; otherwise
// follow their system/browser setting on first visit.
const shouldStartDark = storedDarkModePref !== null ? storedDarkModePref === "true" : systemPrefersDark;

if (shouldStartDark) {
  document.body.classList.add("dark-mode");
  darkModeBtn.textContent = "☀️";
  darkModeBtn.setAttribute("aria-pressed", "true");
}

darkModeBtn.addEventListener("click", () => {
  const isDark = document.body.classList.toggle("dark-mode");
  localStorage.setItem("darkMode", isDark);
  darkModeBtn.setAttribute("aria-pressed", isDark);
  darkModeBtn.innerHTML = isDark ? "☀️ <span class='visually-hidden'>Toggle dark mode</span>" : "🌙 <span class='visually-hidden'>Toggle dark mode</span>";
});

const clearFavoritesBtn = document.getElementById("clearFavoritesBtn");
clearFavoritesBtn.addEventListener("click", () => {
  const favorites = getFavorites();
  if (Object.keys(favorites).length === 0) return;

  const backup = favorites;
  clearAllFavorites();

  showUndoToast(`Cleared ${Object.keys(backup).length} favorites`, () => {
    saveFavorites(backup);
    renderFavorites();
    displayRestaurants(allRestaurants);
    showToast("Favorites restored", "success");
  });
});

const exportFavoritesBtn = document.getElementById("exportFavoritesBtn");
exportFavoritesBtn.addEventListener("click", exportFavoritesAsCsv);

const copyListBtn = document.getElementById("copyListBtn");
copyListBtn.addEventListener("click", copyResultsListAsText);

// Check the URL for a shared place (and its categories) on page load
function checkForSharedRestaurant() {
  const params = new URLSearchParams(window.location.search);
  const lat = params.get("lat");
  const lon = params.get("lon");
  const cats = params.get("cats");

  if (cats) {
    const ids = cats.split(",").filter((id) => getCategoryById(id));
    if (ids.length > 0) {
      selectedCategories = new Set(ids);
      categoryCheckboxes.querySelectorAll("input").forEach((cb) => {
        cb.checked = selectedCategories.has(cb.value);
      });
      updateCategoryButtonLabel();
      updateFoodPrefsVisibility();
    }
  }

  if (lat && lon) {
    const location = [parseFloat(lat), parseFloat(lon)];
    userLocation = location;

    const waitForMap = setInterval(() => {
      if (map) {
        clearInterval(waitForMap);
        map.setView(location, 17);
        findNearbyRestaurants(location);
      }
    }, 200);
  }
}

checkForSharedRestaurant();

// ---- Sidebar tabs: switch between Nearby / Favorites / Recent ----
const resultsTabs = document.querySelectorAll(".results-tab");
resultsTabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    const targetId = tab.dataset.tab;

    resultsTabs.forEach((t) => {
      t.classList.toggle("active", t === tab);
      t.setAttribute("aria-selected", String(t === tab));
    });

    document.querySelectorAll(".results-panel").forEach((panel) => {
      panel.hidden = panel.id !== targetId;
    });
  });
});

// ---- Register the service worker (enables install + basic offline app-shell) ----
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch((error) => {
      console.warn("Service worker registration failed:", error.message);
    });
  });
}
