function locationPermission(now = Date.now) {
  let grant = null;
  return {
    grant(contents, origin) {
      grant = { id: contents.id, origin, until: now() + 30000 };
    },
    clear() {
      grant = null;
    },
    allows(contents, permission, requestingOrigin) {
      if (
        !grant ||
        permission !== "geolocation" ||
        contents?.id !== grant.id ||
        now() >= grant.until
      )
        return false;
      try {
        return (
          new URL(requestingOrigin).origin === grant.origin &&
          new URL(contents.getURL()).origin === grant.origin
        );
      } catch {
        return false;
      }
    },
  };
}
module.exports = { locationPermission };
