import { Redirect } from 'expo-router';

// Preserve earlier archive links in the shared phone library.
export default function ArchiveScreen() { return <Redirect href="/library" />; }
