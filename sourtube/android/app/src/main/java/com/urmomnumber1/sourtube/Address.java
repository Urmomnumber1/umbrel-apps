package com.urmomnumber1.sourtube;

import java.net.URI;
import java.util.Locale;

/** Turns what someone types as "my Umbrel's address" into the address the app opens (same rules as the computer app). */
final class Address {
    private Address() {}

    static final String EXAMPLE = "That does not look like an address. Example: umbrel.local:3418";

    /** Returns scheme://host[:port], or throws IllegalArgumentException with a message for the person. */
    static String normalize(String input) {
        String text = input == null ? "" : input.trim();
        if (text.isEmpty()) throw new IllegalArgumentException("Type the address of your SourTube server.");
        if (!text.matches("(?i)^[a-z][a-z0-9+.-]*://.*")) text = "http://" + text;
        URI uri;
        try {
            uri = new URI(text);
        } catch (Exception e) {
            throw new IllegalArgumentException(EXAMPLE);
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!scheme.equals("http") && !scheme.equals("https")) {
            throw new IllegalArgumentException("The address has to start with http:// or https://");
        }
        String host = uri.getHost();
        if (host == null || host.isEmpty()) throw new IllegalArgumentException(EXAMPLE);
        host = host.toLowerCase(Locale.ROOT);
        int port = uri.getPort();
        boolean standard = port == -1 || (scheme.equals("http") && port == 80) || (scheme.equals("https") && port == 443);
        return scheme + "://" + host + (standard ? "" : ":" + port);
    }

    /**
     * Pages the app may show: the server itself, and anything on the same machine
     * (Umbrel's login page lives on another port of the same host).
     */
    static boolean sameMachine(String target, String server) {
        try {
            String a = new URI(target).getHost();
            String b = new URI(server).getHost();
            return a != null && a.equalsIgnoreCase(b);
        } catch (Exception e) {
            return false;
        }
    }

    static boolean isWeb(String target) {
        return target != null && target.matches("(?i)^https?://.*");
    }
}
