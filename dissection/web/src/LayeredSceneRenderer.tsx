import { useLayoutEffect } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Light } from "three";

export function LayeredAtlasRenderer({ overlayVisible, connectivityVisible = false }: { overlayVisible: boolean; connectivityVisible?: boolean }) {
  const { camera, gl, scene } = useThree();
  useLayoutEffect(() => {
    scene.traverse((object) => {
      if (object instanceof Light) {
        object.layers.enable(1);
        object.layers.enable(2);
      }
    });
  }, [scene]);
  useFrame(() => {
    camera.layers.set(0);
    gl.autoClear = true;
    gl.render(scene, camera);
    if (overlayVisible || connectivityVisible) {
      const background = scene.background;
      gl.autoClear = false;
      gl.clearDepth();
      scene.background = null;
      if (overlayVisible) { camera.layers.set(1); gl.render(scene, camera); }
      if (connectivityVisible) { camera.layers.set(2); gl.render(scene, camera); }
      scene.background = background;
    }
    camera.layers.enableAll();
    gl.autoClear = true;
  }, 1);
  return null;
}
