import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { ActivityIndicator, Pressable, SafeAreaView, StyleSheet, Text, TextInput, View } from 'react-native';

const API_BASE = (process.env.EXPO_PUBLIC_API_BASE || '').replace(/\/$/, '');
const TENANT_ID = process.env.EXPO_PUBLIC_TENANT_ID || 'tenant_001';

export default function App() {
  const [pin, setPin] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function signIn() {
    if (!/^\d{4}$/.test(pin)) {
      setError('Enter the four-digit admin PIN.');
      return;
    }
    if (!API_BASE) {
      setError('The admin app API is not configured yet.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`${API_BASE}/api/auth/${TENANT_ID}/pin-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.detail || 'PIN sign-in failed.');
      setToken(payload.access_token || null);
      setPin('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PIN sign-in failed.');
    } finally {
      setBusy(false);
    }
  }

  if (!token) {
    return (
      <SafeAreaView style={styles.safe}>
        <StatusBar style="light" />
        <View style={styles.container}>
          <Text style={styles.eyebrow}>MEEKA'S ERP</Text>
          <Text style={styles.title}>Admin mobile</Text>
          <Text style={styles.subtitle}>Enter your admin PIN to view reports and administrative information.</Text>
          <TextInput
            value={pin}
            onChangeText={(value) => setPin(value.replace(/\D/g, '').slice(0, 4))}
            keyboardType="number-pad"
            secureTextEntry
            maxLength={4}
            placeholder="••••"
            placeholderTextColor="#776b54"
            style={styles.pin}
            accessibilityLabel="Admin PIN"
          />
          {!!error && <Text style={styles.error}>{error}</Text>}
          <Pressable style={[styles.button, busy && styles.buttonDisabled]} onPress={signIn} disabled={busy}>
            {busy ? <ActivityIndicator color="#17130b" /> : <Text style={styles.buttonText}>Continue</Text>}
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" />
      <View style={styles.container}>
        <Text style={styles.eyebrow}>MEEKA'S ERP</Text>
        <Text style={styles.title}>Admin mobile</Text>
        <Text style={styles.subtitle}>Reporting and administrative workspace. Live operational actions stay in the web ERP.</Text>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Foundation ready</Text>
          <Text style={styles.cardText}>The next screen will connect to read-only reporting APIs.</Text>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#17130b' },
  container: { flex: 1, padding: 28, justifyContent: 'center' },
  eyebrow: { color: '#d8a928', fontSize: 12, fontWeight: '800', letterSpacing: 3 },
  title: { color: '#fff8e6', fontSize: 36, fontWeight: '900', marginTop: 10 },
  subtitle: { color: '#c7bda7', fontSize: 16, lineHeight: 24, marginTop: 12, maxWidth: 420 },
  card: { backgroundColor: '#211b10', borderColor: '#5b4515', borderWidth: 1, borderRadius: 18, padding: 20, marginTop: 28 },
  cardTitle: { color: '#fff8e6', fontSize: 18, fontWeight: '800' },
  cardText: { color: '#c7bda7', fontSize: 14, lineHeight: 21, marginTop: 8 },
  pin: { backgroundColor: '#211b10', borderColor: '#5b4515', borderWidth: 1, borderRadius: 14, color: '#fff8e6', fontSize: 28, letterSpacing: 12, marginTop: 24, paddingHorizontal: 18, paddingVertical: 14, textAlign: 'center' },
  button: { backgroundColor: '#d8a928', borderRadius: 14, marginTop: 14, paddingVertical: 15, alignItems: 'center' },
  buttonDisabled: { opacity: 0.65 },
  buttonText: { color: '#17130b', fontSize: 16, fontWeight: '900' },
  error: { color: '#fca5a5', fontSize: 13, fontWeight: '700', marginTop: 12 },
});
