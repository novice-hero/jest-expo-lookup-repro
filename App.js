import { Text, View } from 'react-native';

// The app itself is not part of the repro. The tests in __tests__ are.
export default function App() {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
      <Text>jest-expo lookup repro</Text>
    </View>
  );
}
