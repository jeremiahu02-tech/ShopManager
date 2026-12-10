/* License, beta timer, and renewal checks. Everything runs on the device, with no server.
   Renewal codes are signed with the admin's PRIVATE key (shop-manager-admin/keygen.html).
   This file contains only the PUBLIC key, so the app can verify codes but cannot create them. */
const LICENSE = (() => {
    const KEY = "sm.license.v1";
    const DAY = 24 * 60 * 60 * 1000;
    const BETA_DAYS = 30;
    const WARN_DAYS = 5;
    const CLOCK_TOLERANCE_MS = 5 * 60 * 1000;
    const MAX_CODE_AGE_MS = 60 * DAY;
    const ALLOWED_DAYS = [30, 90, 365];

    // Set these two values before publishing:
    // PUBLIC_KEY_JWK: paste the public key that keygen.html generates (safe to publish).
    // RENEWAL_WHATSAPP: your WhatsApp number, international format, no "+", e.g. "2348012345678".
    const PUBLIC_KEY_JWK = {
        "crv": "P-256",
        "ext": true,
        "key_ops": [
            "verify"
        ],
        "kty": "EC",
        "x": "MsF4fYuEPDKmrF0vjeuZWViEOMoNyCtZL4NqTeCRhzA",
        "y": "mAWnUSQMnP7baWp1t6lyI968rhCzcpjeZ4-y7B239Hs"
    };
    const RENEWAL_WHATSAPP = "2349130860225";

    const b64uEncode = (bytes) =>
        btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const b64uDecode = (s) => {
        let t = s.replace(/-/g, "+").replace(/_/g, "/");
        while (t.length % 4) t += "=";
        return Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
    };

    let st;
    try { st = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { st = {}; }
    const save = () => localStorage.setItem(KEY, JSON.stringify(st));

    // First launch: create the Shop ID and start the 30-day beta
    const launchNow = Date.now();
    if (!st.shopId) st.shopId = "SM-" + (10000 + Math.floor(Math.random() * 90000));
    if (!st.betaStartDate) {
        st.betaStartDate = launchNow;
        st.licenseExpiry = launchNow + BETA_DAYS * DAY;
    }
    st.usedCodes = st.usedCodes || [];
    st.lastSeenTimestamp = st.lastSeenTimestamp || 0;
    save();

    // Current state. The clock check blocks writes while the device clock is behind lastSeenTimestamp.
    // lastSeenTimestamp only moves forward, so the lock clears once the clock is corrected.
    function status() {
        const t = Date.now();
        const clockBehind = t < st.lastSeenTimestamp - CLOCK_TOLERANCE_MS;
        if (!clockBehind && t > st.lastSeenTimestamp) {
            st.lastSeenTimestamp = t;
            save();
        }
        const daysLeft = Math.ceil((st.licenseExpiry - t) / DAY);
        let state;
        if (clockBehind) state = "clock";
        else if (t > st.licenseExpiry) state = "expired";
        else state = st.renewed ? "active" : "beta";
        return {
            state,
            locked: state === "clock" || state === "expired",
            shopId: st.shopId,
            expiry: st.licenseExpiry,
            daysLeft,
            warn: daysLeft <= WARN_DAYS,
            renewed: !!st.renewed,
        };
    }

    // Verifies a renewal code entirely on the device.
    // Format: base64url(payloadJSON) + "." + base64url(ECDSA signature)
    async function applyCode(raw) {
        if (status().state === "clock") throw new Error("Fix your phone's date and time first, then try again.");
        if (!window.crypto || !crypto.subtle) throw new Error("Activation needs a secure (https) connection.");
        if (!PUBLIC_KEY_JWK) throw new Error("Renewal is not set up in this version yet.");

        const parts = String(raw || "").trim().split(".");
        if (parts.length !== 2) throw new Error("That code does not look right. Check it and try again.");
        let payloadBytes, sigBytes;
        try {
            payloadBytes = b64uDecode(parts[0]);
            sigBytes = b64uDecode(parts[1]);
        } catch (e) {
            throw new Error("That code does not look right.");
        }

        const key = await crypto.subtle.importKey("jwk", PUBLIC_KEY_JWK, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
        const valid = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sigBytes, payloadBytes);
        if (!valid) throw new Error("That code is not valid for this app.");

        let p;
        try { p = JSON.parse(new TextDecoder().decode(payloadBytes)); } catch (e) {
            throw new Error("That code does not look right.");
        }
        if (p.sid !== st.shopId) throw new Error(`This code is for a different Shop ID (${p.sid}).`);
        if (!p.nonce || st.usedCodes.includes(p.nonce)) throw new Error("This code has already been used.");
        if (!ALLOWED_DAYS.includes(p.days)) throw new Error("This code has an unknown plan.");
        const t = Date.now();
        if (!Number.isFinite(p.iat) || p.iat > t + CLOCK_TOLERANCE_MS || t - p.iat > MAX_CODE_AGE_MS) {
            throw new Error("This code has expired. Ask for a new one.");
        }

        // Renewing early adds time to what is left; renewing after expiry starts from today
        st.licenseExpiry = Math.max(t, st.licenseExpiry) + p.days * DAY;
        st.usedCodes.push(p.nonce);
        st.renewed = true;
        save();
        return { expiry: st.licenseExpiry, days: p.days };
    }

    return { status, applyCode, RENEWAL_WHATSAPP };
})();