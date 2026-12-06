package com.urmomnumber1.sourtube;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class AddressTest {
    @Test
    public void addsHttpAndKeepsOnlyTheOrigin() {
        assertEquals("http://umbrel.local:3418", Address.normalize("umbrel.local:3418"));
        assertEquals("http://umbrel.local:3418", Address.normalize("  http://Umbrel.local:3418/#/shorts  "));
        assertEquals("http://192.168.1.20:3418", Address.normalize("192.168.1.20:3418/some/page?x=1"));
        assertEquals("https://tube.example.com", Address.normalize("https://tube.example.com:443/"));
        assertEquals("http://umbrel", Address.normalize("umbrel:80"));
    }

    @Test
    public void refusesWhatIsNotAWebAddress() {
        assertThrows(IllegalArgumentException.class, () -> Address.normalize(""));
        assertThrows(IllegalArgumentException.class, () -> Address.normalize("   "));
        assertThrows(IllegalArgumentException.class, () -> Address.normalize("file:///etc/passwd"));
        assertThrows(IllegalArgumentException.class, () -> Address.normalize("javascript://alert(1)"));
        assertThrows(IllegalArgumentException.class, () -> Address.normalize("http://"));
        assertThrows(IllegalArgumentException.class, () -> Address.normalize("not an address"));
    }

    @Test
    public void staysOnTheServersMachine() {
        String server = "http://umbrel.local:3418";
        assertTrue(Address.sameMachine("http://umbrel.local:3418/#/watch/abc", server));
        assertTrue(Address.sameMachine("http://UMBREL.local/login", server));
        assertFalse(Address.sameMachine("https://example.com/", server));
        assertFalse(Address.sameMachine("http://umbrel.local.example.com/", server));
        assertFalse(Address.sameMachine("intent://scan", server));
        assertFalse(Address.sameMachine("not a url", server));
    }

    @Test
    public void knowsWebLinks() {
        assertTrue(Address.isWeb("https://example.com"));
        assertTrue(Address.isWeb("HTTP://example.com"));
        assertFalse(Address.isWeb("intent://x"));
        assertFalse(Address.isWeb(null));
    }
}
