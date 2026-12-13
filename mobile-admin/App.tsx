import { StatusBar } from 'expo-status-bar';
import { SafeAreaView, StyleSheet, Text, View } from 'react-native';

export default function App() {
  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" />
      <View style={styles.container}>
        <Text style={styles.eyebrow}>MEEKA'S ERP</Text>
        <Text style={styles.title}>Admin mobile</Text>
        <Text style={styles.subtitle}>
          Reporting and administrative workspace. Live operational actions stay in the web ERP.
        </Text>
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
});
