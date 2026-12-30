import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Alert, Platform } from 'react-native';

// Photos are shrunk to this many pixels on the long side before upload. Phone cameras take 3000-4000 px
// photos of several MB each, which upload slowly on mobile data. The server never uses more than this:
// Sonnet sees 1568 px and the photo model 224 px, and 2000 px is still plenty for future training.
const MAX_SIDE = 2000;
const JPEG_QUALITY = 0.9;

async function shrink(asset: ImagePicker.ImagePickerAsset): Promise<string> {
  const { uri, width, height } = asset;
  if (Platform.OS === 'web' || !width || !height || Math.max(width, height) <= MAX_SIDE) return uri;
  try {
    const context = ImageManipulator.manipulate(uri).resize(width >= height ? { width: MAX_SIDE } : { height: MAX_SIDE });
    const image = await context.renderAsync();
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: JPEG_QUALITY });
    return saved.uri;
  } catch (err) {
    console.warn('Could not shrink photo, uploading the original:', err);
    return uri;
  }
}

/** Take or pick a photo. Returns its uri, or null if the user cancelled. Throws if permission is denied. */
export async function getPhoto(source: 'camera' | 'gallery'): Promise<string | null> {
  let picked: ImagePicker.ImagePickerResult;
  if (source === 'camera') {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') throw new Error('Permission to use the camera was denied');
    picked = await ImagePicker.launchCameraAsync({ allowsEditing: true, quality: 1 });
  } else {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') throw new Error('Permission to access the gallery was denied');
    picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, quality: 1 });
  }
  return picked.canceled ? null : shrink(picked.assets[0]);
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
