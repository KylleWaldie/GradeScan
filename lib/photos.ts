import * as ImagePicker from 'expo-image-picker';
import { Alert, Platform } from 'react-native';

/** Take or pick a photo. Returns its uri, or null if the user cancelled. Throws if permission is denied. */
export async function getPhoto(source: 'camera' | 'gallery'): Promise<string | null> {
  if (source === 'camera') {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') throw new Error('Permission to use the camera was denied');
    const picked = await ImagePicker.launchCameraAsync({ allowsEditing: true, quality: 1 });
    return picked.canceled ? null : picked.assets[0].uri;
  }
  const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (status !== 'granted') throw new Error('Permission to access the gallery was denied');
  const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, quality: 1 });
  return picked.canceled ? null : picked.assets[0].uri;
}

/** "Are you sure?" dialog that works on phones and in the browser. */
export function confirmAction(title: string, message: string, confirmLabel = 'Delete'): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(window.confirm(`${title}\n\n${message}`));
  return new Promise(resolve =>
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: confirmLabel, style: 'destructive', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) }));
}
