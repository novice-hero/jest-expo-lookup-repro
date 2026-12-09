// Renders a screen that loads @expo/ui/swift-ui through a chain of 3 app modules.
// expo-router loads route files while it renders, so React's reconciler is on the stack too.
const { render } = require('@testing-library/react-native');

function Screen() {
  require('../src/m01');
  return null;
}

test('loads @expo/ui/swift-ui while rendering a screen (09)', async () => {
  await render(<Screen />);
});
