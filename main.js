import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';

let camera, scene, renderer;
let model, meshWithMorphs, skinnedMesh;
let standardMaterial;
const bonesByName = {};
let controls;
const fbxLoader = new FBXLoader();
const textureLoader = new THREE.TextureLoader();

// Game state
let isAnimating = false;
let animationProgress = 0;
let animationDuration = 1; // in seconds
let animationFrames = []; // Array of { influences, headYaw, headPitch, boneRotations }
const clock = new THREE.Clock();

// Pimple Popper game variables
let pimples = [];
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();
let score = 0;
let audioContext;
const audioBuffers = {};
let nextPimpleTime = 0;
const pimpleSpawnRate = 2; // seconds

// --- AUDIO SETUP ---
async function initAudio() {
    if (audioContext) return;
    try {
        audioContext = new (window.AudioContext || window.webkitAudioContext)();
        await Promise.all([
            loadSound('pop1', '/cave_hit1.wav'),
            loadSound('pop2', '/cave_hit2.wav')
        ]);
        console.log("Audio initialized and sounds loaded.");
    } catch (e) {
        console.error("Web Audio API is not supported in this browser or failed to init.", e);
    }
}

async function loadSound(name, url) {
    if (!audioContext) return;
    try {
        const response = await fetch(url);
        const arrayBuffer = await response.arrayBuffer();
        const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
        audioBuffers[name] = audioBuffer;
    } catch (error) {
        console.error(`Failed to load sound: ${name}`, error);
    }
}

function playSound(name) {
    if (!audioContext || !audioBuffers[name]) return;
    const source = audioContext.createBufferSource();
    source.buffer = audioBuffers[name];
    source.connect(audioContext.destination);
    source.start(0);
}

// Animation state
let loopAnimation = true; // Start with looping enabled
const sliders = {};
const boneSliders = {};
let fullbrightMaterial;

init();
animate();

function init() {
    // Scene
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x333333);

    // Camera
    camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 1000);
    camera.position.set(0, 0.5, 2);

    // Renderer
    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true; // Enable shadows
    renderer.shadowMap.type = THREE.PCFSoftShadowMap; // Softer shadows
    document.body.appendChild(renderer.domElement);
    // Disable pointer events on the renderer canvas initially
    // to allow scrolling over it. It will be enabled for OrbitControls.
    renderer.domElement.style.pointerEvents = 'none';

    // Controls
    controls = new OrbitControls(camera, renderer.domElement);
    // Re-enable pointer events only for the canvas for controls to work
    renderer.domElement.style.pointerEvents = 'auto';
    controls.enableDamping = true;
    controls.target.set(0, 0.5, 0);
    controls.minDistance = 1;
    controls.maxDistance = 3;
    controls.enablePan = false; // Keep the head centered
    controls.update();

    // Lighting
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.5); // Lowered intensity for darker shadows
    scene.add(ambientLight);

    const directionalLight = new THREE.DirectionalLight(0xffffff, 3); // Increased intensity for stronger highlights
    directionalLight.position.set(1, 1, 1).normalize();
    directionalLight.castShadow = true; // Enable shadow casting
    // Configure shadow camera properties
    directionalLight.shadow.camera.top = 2;
    directionalLight.shadow.camera.bottom = -2;
    directionalLight.shadow.camera.left = -2;
    directionalLight.shadow.camera.right = 2;
    directionalLight.shadow.camera.near = 0.1;
    directionalLight.shadow.camera.far = 10;
    scene.add(directionalLight);

    // Materials
    standardMaterial = new THREE.MeshStandardMaterial({
        map: null,
        roughness: 0.8,
        morphTargets: true
    });
    // Create the fullbright material here, even if it's not used immediately
    fullbrightMaterial = new THREE.MeshBasicMaterial({
        map: standardMaterial.map,
        morphTargets: true,
        toneMapped: false
    });

    textureLoader.load('/mike_facemap3.png', (texture) => {
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        standardMaterial.map = texture;
        standardMaterial.needsUpdate = true;
        // Also apply to fullbright material
        fullbrightMaterial.map = texture;
        fullbrightMaterial.needsUpdate = true;
    }, undefined, (error) => {
        console.error('Error loading default texture.', error);
    });

    // UI event listeners for the game
    document.getElementById('start-button').addEventListener('click', startGame);
    document.getElementById('restart-button').addEventListener('click', startGame);
    
    // Core event listeners
    window.addEventListener('resize', onWindowResize);
    renderer.domElement.addEventListener('click', onCanvasClick);
    
    // Initial model load
    fbxLoader.load('/male_07_face.fbx', (fbx) => {
        setupModel(fbx);
    }, undefined, (error) => {
         console.error('Error loading initial model:', error);
         document.getElementById('status-message').textContent = 'Error loading default model.';
    });
}

function startGame() {
    initAudio(); // Initialize audio on user interaction
    document.getElementById('start-overlay').style.display = 'none';
    document.getElementById('win-screen').style.display = 'none';
    document.getElementById('game-ui').style.display = 'block';
    resetGame();
}

function resetGame() {
    // Clear existing pimples
    pimples.forEach(p => scene.remove(p));
    pimples = [];
    
    score = 0;
    updateUI();
    
    // Set timer for first pimple
    nextPimpleTime = clock.getElapsedTime() + pimpleSpawnRate;
    
    if (model) {
        spawnPimples();
    }
}

function updateUI() {
    document.getElementById('score').textContent = score;
    document.getElementById('remaining').textContent = pimples.length;
}

function onWindowResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
}

function onCanvasClick(event) {
    if (pimples.length === 0 || isAnimating) return; // Don't pop while animating

    mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;

    raycaster.setFromCamera(mouse, camera);

    const intersects = raycaster.intersectObjects(pimples);

    if (intersects.length > 0) {
        popPimple(intersects[0].object);
    }
}

function popPimple(pimpleMesh) {
    // Play sound
    playSound(Math.random() < 0.5 ? 'pop1' : 'pop2');

    // Remove from scene and array
    scene.remove(pimpleMesh);
    pimpleMesh.geometry.dispose();
    pimpleMesh.material.dispose();
    pimples = pimples.filter(p => p !== pimpleMesh);

    // Update score
    score++;
    updateUI();
    
    // Trigger AI reaction
    triggerPimplePopReaction();

    // Check for win condition
    if (pimples.length === 0) {
        setTimeout(() => {
            // Only show win screen if the game hasn't restarted
            if (document.getElementById('game-ui').style.display === 'block') {
                 document.getElementById('win-screen').style.display = 'flex';
            }
        }, 2000); // Wait 2 seconds before showing win screen
    }
}

function spawnPimples() {
    // This function is now deprecated in favor of spawnSinglePimple over time.
    // Kept here in case we want to revert to a level-based system.
    // Initially start with a few pimples for immediate action.
    for (let i = 0; i < 3; i++) {
        spawnSinglePimple();
    }
}

function spawnSinglePimple() {
    if (!meshWithMorphs) return;

    // A simple bounding volume for where pimples can spawn on the face
    // These values are based on observation of the model's position and scale.
    const spawnArea = {
        min: new THREE.Vector3(-0.25, 0.1, 0.8),
        max: new THREE.Vector3(0.25, 0.7, 0.8)
    };

    // Random point in front of the face
    const origin = new THREE.Vector3(
        THREE.MathUtils.randFloat(spawnArea.min.x, spawnArea.max.x),
        THREE.MathUtils.randFloat(spawnArea.min.y, spawnArea.max.y),
        spawnArea.max.z + Math.random() * 0.5 // Start slightly in front
    );

    // Raycast towards the back of the head
    const direction = new THREE.Vector3(0, 0, -1);
    
    raycaster.set(origin, direction);
    const intersects = raycaster.intersectObject(meshWithMorphs, false);

    if (intersects.length > 0) {
        const intersectPoint = intersects[0].point;
        
        const pimpleMaterial = new THREE.MeshStandardMaterial({ color: 0xff0000, roughness: 0.5 });
        const pimpleGeometry = new THREE.SphereGeometry(0.015, 16, 16);

        const pimple = new THREE.Mesh(pimpleGeometry, pimpleMaterial);
        pimple.position.copy(intersectPoint);
        pimple.castShadow = true;
        scene.add(pimple);
        pimples.push(pimple);
        updateUI();
    }
}

function setupModel(fbxObject) {
    if (model) {
        scene.remove(model);
    }
    
    // Clear old state
    for (const key in bonesByName) delete bonesByName[key];
    isAnimating = false;
    animationFrames = [];
    meshWithMorphs = null;
    skinnedMesh = null;

    model = fbxObject;
    model.scale.setScalar(0.01);
    model.position.y = -0.5;

    let candidateMeshes = [];
    model.traverse((child) => {
        if (child.isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
            child.material = standardMaterial;

            if (child.isSkinnedMesh || (child.morphTargetDictionary && child.morphTargetInfluences)) {
                 candidateMeshes.push(child);
            }
        }
    });
    
    if (candidateMeshes.length > 0) {
        candidateMeshes.sort((a, b) => {
            const aScore = (Object.keys(a.morphTargetDictionary || {}).length) + (a.isSkinnedMesh ? a.skeleton.bones.length : 0);
            const bScore = (Object.keys(b.morphTargetDictionary || {}).length) + (b.isSkinnedMesh ? b.skeleton.bones.length : 0);
            return bScore - aScore;
        });
        
        const bestCandidate = candidateMeshes[0];

        if (bestCandidate.morphTargetDictionary && Object.keys(bestCandidate.morphTargetDictionary).length > 0) {
            meshWithMorphs = bestCandidate;
        }
        if (bestCandidate.isSkinnedMesh) {
            skinnedMesh = bestCandidate;
            skinnedMesh.skeleton.bones.forEach(bone => {
                bonesByName[bone.name] = bone;
            });
        }
    }
    
    scene.add(model);
    
    // Spawn pimples now that the model mesh is available
    if (document.getElementById('start-overlay').style.display === 'none') {
       resetGame();
    }
}

function setupHeadRotationSliders() {
    const slidersContainer = document.getElementById('sliders');

    // Yaw slider (left/right)
    const yawSliderContainer = document.createElement('div');
    yawSliderContainer.classList.add('slider-container');
    const yawLabel = document.createElement('label');
    yawLabel.textContent = 'headYaw';
    const yawSlider = document.createElement('input');
    yawSlider.type = 'range';
    yawSlider.min = -0.5;
    yawSlider.max = 0.5;
    yawSlider.step = 0.01;
    yawSlider.value = 0;
    yawSlider.addEventListener('input', (event) => {
        if (model) {
            isAnimating = false; // Stop AI animation if user interacts with sliders
            model.rotation.y = parseFloat(event.target.value);
        }
    });
    sliders['headYaw'] = yawSlider;
    yawSliderContainer.appendChild(yawLabel);
    yawSliderContainer.appendChild(yawSlider);
    slidersContainer.appendChild(yawSliderContainer);

    // Pitch slider (up/down)
    const pitchSliderContainer = document.createElement('div');
    pitchSliderContainer.classList.add('slider-container');
    const pitchLabel = document.createElement('label');
    pitchLabel.textContent = 'headPitch';
    const pitchSlider = document.createElement('input');
    pitchSlider.type = 'range';
    pitchSlider.min = -0.3;
    pitchSlider.max = 0.3;
    pitchSlider.step = 0.01;
    pitchSlider.value = 0;
    pitchSlider.addEventListener('input', (event) => {
        if (model) {
            isAnimating = false; // Stop AI animation if user interacts with sliders
            model.rotation.x = parseFloat(event.target.value);
        }
    });
    sliders['headPitch'] = pitchSlider;
    pitchSliderContainer.appendChild(pitchLabel);
    pitchSliderContainer.appendChild(pitchSlider);
    slidersContainer.appendChild(pitchSliderContainer);
}

function setupMorphTargetSliders(mesh) {
    const slidersContainer = document.getElementById('sliders');
    const morphTargetDictionary = mesh.morphTargetDictionary;
    const morphTargetInfluences = mesh.morphTargetInfluences;

    for (const [key, value] of Object.entries(morphTargetDictionary)) {
        const sliderContainer = document.createElement('div');
        sliderContainer.classList.add('slider-container');

        const label = document.createElement('label');
        label.textContent = key;
        
        const slider = document.createElement('input');
        slider.type = 'range';
        slider.min = 0;
        slider.max = 1; // Use the standard 0-1 influence range
        slider.step = 0.01;
        slider.value = morphTargetInfluences[value];

        slider.addEventListener('input', (event) => {
            isAnimating = false; // Stop AI animation if user interacts with sliders
            morphTargetInfluences[value] = parseFloat(event.target.value);
        });
        
        sliders[key] = slider;

        sliderContainer.appendChild(label);
        sliderContainer.appendChild(slider);
        slidersContainer.appendChild(sliderContainer);
    }
}

function setupBoneControls(skeleton) {
    const container = document.getElementById('bone-controls-container');
    container.innerHTML = ''; // Clear previous controls

    if (!skeleton || skeleton.bones.length === 0) return;

    const header = document.createElement('h2');
    header.textContent = 'Bone Controls';
    container.appendChild(header);

    const boneList = document.createElement('div');
    container.appendChild(boneList);

    skeleton.bones.forEach(bone => {
        bonesByName[bone.name] = bone;
        const boneControl = document.createElement('div');
        boneControl.className = 'bone-control';

        const boneLabel = document.createElement('span');
        boneLabel.className = 'bone-control-label';
        boneLabel.textContent = bone.name;
        boneControl.appendChild(boneLabel);

        boneSliders[bone.name] = {};

        ['x', 'y', 'z'].forEach(axis => {
            const sliderContainer = document.createElement('div');
            sliderContainer.className = 'bone-slider-container';
            const label = document.createElement('label');
            label.textContent = axis.toUpperCase();

            const slider = document.createElement('input');
            slider.type = 'range';
            slider.min = -Math.PI / 2;
            slider.max = Math.PI / 2;
            slider.step = 0.01;
            slider.value = bone.rotation[axis];
            slider.addEventListener('input', (e) => {
                isAnimating = false;
                bone.rotation[axis] = parseFloat(e.target.value);
            });

            boneSliders[bone.name][axis] = slider;
            sliderContainer.appendChild(label);
            sliderContainer.appendChild(slider);
            boneControl.appendChild(sliderContainer);
        });

        boneList.appendChild(boneControl);
    });
}

function handleFullbrightToggle(event) {
    if (!model) return;

    const isFullbright = event.target.checked;
    const newMaterial = isFullbright ? fullbrightMaterial : standardMaterial;

    model.traverse((child) => {
        if (child.isMesh) {
            child.material = newMaterial;
        }
    });
}

function handleAlphaToggle(event) {
    const isTransparent = event.target.checked;

    // Apply to both materials so the setting persists when toggling fullbright
    standardMaterial.transparent = isTransparent;
    fullbrightMaterial.transparent = isTransparent;

    // A small alphaTest can help with z-fighting on transparent textures
    standardMaterial.alphaTest = isTransparent ? 0.1 : 0;
    fullbrightMaterial.alphaTest = isTransparent ? 0.1 : 0;

    standardMaterial.needsUpdate = true;
    fullbrightMaterial.needsUpdate = true;
}

function handleImportTexture() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = e => {
        const file = e.target.files[0];
        if (!file) return;

        const url = URL.createObjectURL(file);
        document.getElementById('status-message').textContent = `Loading texture ${file.name}...`;

        textureLoader.load(url, (texture) => {
            // Dispose of the old texture to free up memory
            if (standardMaterial.map) {
                standardMaterial.map.dispose();
            }

            texture.colorSpace = THREE.SRGBColorSpace;
            texture.wrapS = THREE.RepeatWrapping;
            texture.wrapT = THREE.RepeatWrapping;
            
            // Apply new texture to both materials
            standardMaterial.map = texture;
            standardMaterial.needsUpdate = true;
            fullbrightMaterial.map = texture;
            fullbrightMaterial.needsUpdate = true;
            
            document.getElementById('status-message').textContent = `Texture ${file.name} applied.`;
            URL.revokeObjectURL(url);
        }, undefined, (error) => {
            console.error('Error loading texture:', error);
            document.getElementById('status-message').textContent = 'Failed to load texture.';
            URL.revokeObjectURL(url);
        });
    };
    input.click();
}

function handleImportFBX() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.fbx';
    input.onchange = e => {
        const file = e.target.files[0];
        if (!file) return;

        const url = URL.createObjectURL(file);
        document.getElementById('status-message').textContent = `Loading ${file.name}...`;

        fbxLoader.load(url, (fbx) => {
            setupModel(fbx);
            URL.revokeObjectURL(url);
        }, (xhr) => {
            if (xhr.lengthComputable) {
                const percentComplete = (xhr.loaded / xhr.total) * 100;
                document.getElementById('status-message').textContent = `Loading ${file.name}... ${Math.round(percentComplete)}%`;
            }
        }, (error) => {
            console.error('Error loading custom FBX:', error);
            document.getElementById('status-message').textContent = 'Failed to load FBX model.';
            URL.revokeObjectURL(url);
        });
    };
    input.click();
}

function handleImportAnimation() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.fska,application/json';

    input.onchange = e => {
        const file = e.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (event) => {
            try {
                const data = JSON.parse(event.target.result);
                loadAnimationData(data);
            } catch (error) {
                console.error("Failed to parse or load animation file:", error);
                document.getElementById('status-message').textContent = "Error: Invalid animation file.";
            }
        };
        reader.readAsText(file);
    };

    input.click();
}

function loadAnimationData(data) {
    if (!data || !data.frames || !Array.isArray(data.frames)) {
        throw new Error("Invalid animation data: 'frames' array not found.");
    }
    
    const hasShapeKeys = meshWithMorphs && Object.keys(meshWithMorphs.morphTargetDictionary).length > 0;
    const hasBones = skinnedMesh && skinnedMesh.skeleton.bones.length > 0;

    if (!hasShapeKeys && !hasBones) {
        document.getElementById('status-message').textContent = "Load a model with matching features first.";
        throw new Error("Model not ready to load animation.");
    }

    // Load meta
    const title = data.meta?.title || "Imported Animation";
    document.getElementById('animation-title').value = title;
    
    // The shape key map from the file. Might be useful for re-mapping if models change.
    const fileShapeKeyMap = data.meta?.shapeKeyMap || {};
    const currentShapeKeyMap = hasShapeKeys ? meshWithMorphs.morphTargetDictionary : {};
    
    // Bone map from the file
    const fileBoneMap = data.meta?.boneNameMap || [];

    animationFrames = data.frames.map(frame => {
        const newInfluences = new Float32Array(hasShapeKeys ? meshWithMorphs.morphTargetInfluences.length : 0).fill(0);
        
        // This logic handles both legacy (index-based) and modern (name-based) files.
        if (hasShapeKeys && frame.influences) {
            if ((data.meta?.version === "1.0" || data.meta?.version === "1.1") || Object.keys(fileShapeKeyMap).length === 0) {
                // Legacy loading: Assume influence array indices match
                frame.influences.forEach((val, i) => {
                    if (i < newInfluences.length) newInfluences[i] = val;
                });
            } else {
                 // New loading: Use map to match shape keys by name
                for(const key in fileShapeKeyMap) {
                    if(currentShapeKeyMap.hasOwnProperty(key)) {
                        const fileIndex = fileShapeKeyMap[key];
                        const currentIndex = currentShapeKeyMap[key];
                        if (fileIndex < frame.influences.length) {
                             newInfluences[currentIndex] = frame.influences[fileIndex];
                        }
                    }
                }
            }
        }
        
        // Load bone rotations
        const boneRotations = {};
        if (hasBones && frame.boneRotations) {
            // Remap by name from file to current bonesByName
            for(const boneName in frame.boneRotations) {
                if (bonesByName.hasOwnProperty(boneName)) {
                    const rot = frame.boneRotations[boneName];
                    // Negate the rotation values from the AI to flip the animation.
                    boneRotations[boneName] = {
                        x: -(parseFloat(rot.x) || 0),
                        y: -(parseFloat(rot.y) || 0),
                        z: -(parseFloat(rot.z) || 0)
                    };
                }
            }
        }

        return {
            influences: newInfluences,
            headYaw: frame.headYaw,
            headPitch: frame.headPitch,
            boneRotations: boneRotations
        };
    });

    animationDuration = Math.max(1, animationFrames.length) / 30.0;
    animationProgress = 0;
    isAnimating = true;

    document.getElementById('status-message').textContent = `Loaded and playing "${title}"`;
    document.getElementById('save-animation').disabled = false;
}

function saveAnimationToFile() {
    const hasShapeKeys = meshWithMorphs && Object.keys(meshWithMorphs.morphTargetDictionary).length > 0;
    const hasBones = skinnedMesh && skinnedMesh.skeleton.bones.length > 0;

    if (!hasShapeKeys && !hasBones) {
        console.warn("Cannot save, no animatable model loaded.");
        return;
    }

    if (!animationFrames || animationFrames.length === 0) {
        console.warn("No animation data to save.");
        return;
    }

    const titleInput = document.getElementById('animation-title');
    let title = titleInput.value.trim().replace(/[^a-z0-9_ -]/gi, '_').replace(/ /g, '_');
    if (!title) {
        title = `animation_${Date.now()}`;
    }

    // Convert Float32Array to a regular array for JSON stringification
    const serializableFrames = animationFrames.map(frame => ({
        influences: Array.from(frame.influences),
        headYaw: frame.headYaw,
        headPitch: frame.headPitch,
        boneRotations: frame.boneRotations,
    }));

    const animationData = {
        meta: {
            version: "1.2", // Incremented version for bone support
            title: titleInput.value.trim() || "Untitled",
            shapeKeyMap: hasShapeKeys ? meshWithMorphs.morphTargetDictionary : {},
            boneNameMap: hasBones ? skeletonToBoneNameArray(skinnedMesh.skeleton) : [],
        },
        frames: serializableFrames,
    };

    const jsonString = JSON.stringify(animationData, null, 2);
    const blob = new Blob([jsonString], { type: "application/json" });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = `${title}.fska`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

function skeletonToBoneNameArray(skeleton) {
    return skeleton.bones.map(bone => bone.name);
}

function animate() {
    requestAnimationFrame(animate);
    const deltaTime = clock.getDelta();
    const elapsedTime = clock.getElapsedTime();
    controls.update();

    // Check if it's time to spawn a new pimple
    if (elapsedTime > nextPimpleTime && document.getElementById('game-ui').style.display === 'block') {
        spawnSinglePimple();
        nextPimpleTime = elapsedTime + pimpleSpawnRate;
    }

    if (isAnimating && animationFrames.length > 0) {
        animationProgress += deltaTime;

        if (loopAnimation) {
            animationProgress = animationProgress % animationDuration;
        } else {
            if (animationProgress > animationDuration) {
                animationProgress = animationDuration;
                isAnimating = false;
                document.getElementById('status-message').textContent = "";
            }
        }

        const frameCount = animationFrames.length;
        const progressRatio = animationProgress / animationDuration;
        // Ensure index stays within bounds [0, frameCount - 1]
        let frameIndex = Math.floor(progressRatio * frameCount);
        frameIndex = Math.min(frameIndex, frameCount - 1);

        const currentFrame = animationFrames[frameIndex];
        
        // Apply morph influences
        if (meshWithMorphs) {
            meshWithMorphs.morphTargetInfluences.forEach((_, index) => {
                 meshWithMorphs.morphTargetInfluences[index] = currentFrame.influences[index];
            });
        }

        // Apply bone rotations
        if (skinnedMesh && currentFrame.boneRotations) {
            // First reset all bones used in the animation to avoid stale rotations
            Object.keys(bonesByName).forEach(bn => bonesByName[bn].rotation.set(0,0,0));
            for (const boneName in currentFrame.boneRotations) {
                if (bonesByName[boneName]) {
                    const rot = currentFrame.boneRotations[boneName];
                    bonesByName[boneName].rotation.set(rot.x || 0, rot.y || 0, rot.z || 0);
                }
            }
        }

        // Apply head rotation
        if (model) {
            model.rotation.y = currentFrame.headYaw;
            model.rotation.x = currentFrame.headPitch;
        }

        // Update sliders to reflect animation
        if (meshWithMorphs) {
            for (const [key, index] of Object.entries(meshWithMorphs.morphTargetDictionary)) {
                if (sliders[key]) {
                    sliders[key].value = meshWithMorphs.morphTargetInfluences[index];
                }
            }
        }
        if (skinnedMesh) {
             for (const boneName in boneSliders) {
                if(bonesByName[boneName]){
                    const bone = bonesByName[boneName];
                    boneSliders[boneName].x.value = bone.rotation.x;
                    boneSliders[boneName].y.value = bone.rotation.y;
                    boneSliders[boneName].z.value = bone.rotation.z;
                }
            }
        }
        if (sliders['headYaw']) sliders['headYaw'].value = currentFrame.headYaw;
        if (sliders['headPitch']) sliders['headPitch'].value = currentFrame.headPitch;
    }

    renderer.render(scene, camera);
}

async function triggerPimplePopReaction() {
    const hasShapeKeys = meshWithMorphs && Object.keys(meshWithMorphs.morphTargetDictionary).length > 0;
    const hasBones = skinnedMesh && skinnedMesh.skeleton.bones.length > 0;

    if (!hasShapeKeys && !hasBones) return;

    const status = document.getElementById('status-message');
    status.textContent = "AI is thinking...";
    status.style.display = 'block';

    const prompts = [
        "A sharp, sudden wince of pain.",
        "A disgusted and pained expression.",
        "Eyes squeezed shut in pain, mouth grimacing.",
        "A recoil in pain and disgust.",
        "A brief expression of intense pain followed by relief."
    ];
    const promptText = prompts[Math.floor(Math.random() * prompts.length)];

    const shapeKeyNames = hasShapeKeys ? Object.keys(meshWithMorphs.morphTargetDictionary) : [];
    const boneNames = hasBones ? Object.keys(bonesByName) : [];
    const frameCount = 45; // ~1.5 seconds at 30fps
    
    let systemPrompt = `You are a master facial animator. Your task is to create a brief facial animation sequence based on the user's description of a reaction.
You will respond with a JSON object containing a 'frames' array for ${frameCount} frames.
- For each frame, provide a JSON object with control names and their influence values.
- You can control head rotation using 'headYaw' (range -0.5 to 0.5) and 'headPitch' (range -0.3 to 0.3).
- You can control shape keys (morph targets) with values from 0.0 to 1.0.
- The animation must start and end at a neutral pose (all values at 0) to smoothly return to the base expression.
- Be subtle. Most values should be low. High values (above 0.5) should be used sparingly.
- You can also control bone rotations via a "boneRotations" key. Use small radian values (e.g., -0.5 to 0.5).
- Only use controls from the provided list. Do not invent new ones.

Available Bones: ${boneNames.join(', ')}
Available Shape Keys: ${shapeKeyNames.join(', ')}
Other Available Controls: headYaw, headPitch

Respond directly with a JSON object with a 'frames' property, and no other text.`;

    try {
        const completion = await websim.chat.completions.create({
            messages: [ { role: "system", content: systemPrompt }, { role: "user", content: promptText } ],
            json: true,
        });

        const llmResponse = JSON.parse(completion.content);
        
        if (!llmResponse || !Array.isArray(llmResponse.frames) || llmResponse.frames.length === 0) {
            throw new Error("AI did not return a valid frames array.");
        }

        animationFrames = llmResponse.frames.map(frame => {
            const influences = new Float32Array(hasShapeKeys ? meshWithMorphs.morphTargetInfluences.length : 0).fill(0);
            let headYaw = 0, headPitch = 0;
            const boneRotations = {};

            for (const key in frame) {
                if (hasShapeKeys && meshWithMorphs.morphTargetDictionary.hasOwnProperty(key)) {
                    const index = meshWithMorphs.morphTargetDictionary[key];
                    influences[index] = Math.max(0, Math.min(1.0, parseFloat(frame[key])));
                } else if (key === 'headYaw') {
                    headYaw = Math.max(-0.5, Math.min(0.5, parseFloat(frame[key])));
                } else if (key === 'headPitch') {
                    headPitch = Math.max(-0.3, Math.min(0.3, parseFloat(frame[key])));
                } else if (key === 'boneRotations' && hasBones && typeof frame.boneRotations === 'object') {
                    for (const boneName in frame.boneRotations) {
                        if (bonesByName.hasOwnProperty(boneName)) {
                            const rot = frame.boneRotations[boneName];
                            // Negate the rotation values from the AI to flip the animation.
                            boneRotations[boneName] = {
                                x: -(parseFloat(rot.x) || 0),
                                y: -(parseFloat(rot.y) || 0),
                                z: -(parseFloat(rot.z) || 0)
                            };
                        }
                    }
                }
            }
            return { influences, headYaw, headPitch, boneRotations };
        });
        
        animationDuration = Math.max(1, frameCount) / 30.0;
        animationProgress = 0;
        isAnimating = true;
        status.textContent = "Ouch!";
    } catch (error) {
        console.error("LLM Error:", error);
        status.textContent = "AI reaction failed.";
        setTimeout(() => { status.style.display = 'none'; }, 2000);
    }
}

async function handleLLMSubmit() {
    const hasShapeKeys = meshWithMorphs && Object.keys(meshWithMorphs.morphTargetDictionary).length > 0;
    const hasBones = skinnedMesh && skinnedMesh.skeleton.bones.length > 0;

    if (!hasShapeKeys && !hasBones) {
        document.getElementById('status-message').textContent = "No model with shape keys or bones is loaded.";
        return;
    }

    const inputElement = document.getElementById('expression-input');
    const framesElement = document.getElementById('frames-input');
    const button = document.getElementById('submit-expression');
    const status = document.getElementById('status-message');

    const promptText = inputElement.value.trim();
    if (!promptText) {
        status.textContent = "Please enter an expression.";
        return;
    }

    button.disabled = true;
    document.getElementById('save-animation').disabled = true;
    status.textContent = "Generating animation frames...";

    const shapeKeyNames = hasShapeKeys ? Object.keys(meshWithMorphs.morphTargetDictionary) : [];
    const boneNames = hasBones ? Object.keys(bonesByName) : [];
    const enableBoneMovement = document.getElementById('bone-movement-checkbox').checked;
    const frameCount = parseInt(framesElement.value, 10);
    
    let systemPrompt = `You are a master facial animator. Your task is to create a facial animation sequence based on a user's description.
When creating an expression, think about how different parts of the face work together to convey an emotion. An expression is rarely isolated to one part of the face. For example, an expression of 'fear' isn't just raised eyebrows; it could involve widened eyes (Eye_Blink), a slightly open mouth (Mouth_Drop), and the head pulling back slightly (a small negative headPitch). Combine multiple shape keys and head movements to create a believable and expressive performance.

You will respond with a JSON object containing a 'title' for the animation and a 'frames' array.
The animation will be represented as an array of JSON objects, where each object is a frame.
You must generate exactly ${frameCount} frames.

- For each frame, provide a JSON object with control names and their influence values.
- You can control head rotation using 'headYaw' (for left/right looking, range -0.5 to 0.5) and 'headPitch' (for up/down looking, range -0.3 to 0.3).
- You can control shape keys (morph targets) with values from 0.0 to 1.0.
- The 'title' should be a short, descriptive string for the animation (e.g., "A quick nod").
- The animation should smoothly transition through the expression over the given number of frames.
- The animation should ideally start and end at a neutral pose (all values near 0) to allow for smooth looping, unless the user's prompt implies a continuous state.
- Be subtle. Most values should be low. High values (above 0.5) should be used sparingly for strong expressions.
- Only use controls from the provided list. Do not invent new ones.`;

    if (enableBoneMovement && boneNames.length > 0) {
        systemPrompt += `
You can also control bone rotations. To do this, add a "boneRotations" key to a frame object.
The "boneRotations" value should be an object where keys are bone names and values are objects containing "x", "y", and "z" rotation values in radians.
- Be subtle with bone rotations. Small values create more realistic movement. A range of -0.7 to 0.7 radians is usually sufficient for most bones.
- You do not need to specify all axes (x,y,z) for a bone, only the ones you want to change.

Available Bones: ${boneNames.join(', ')}
`;
    }

    if (shapeKeyNames.length > 0) {
        systemPrompt += `
Available Shape Keys: ${shapeKeyNames.join(', ')}
`;
    }

    systemPrompt += `
Other Available Controls: headYaw, headPitch

Respond directly with a JSON object containing 'title' and 'frames' properties, and no other text.
Example response for "a quick nod" with 5 frames:
{
  "title": "A Quick Nod",
  "frames": [
    { "headPitch": 0.0 },
    { "headPitch": 0.15 },
    { "headPitch": 0.3 },
    { "headPitch": 0.15 },
    { "headPitch": 0.0 }
  ]
}`;

    try {
        const completion = await websim.chat.completions.create({
            messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: promptText }
            ],
            json: true,
        });

        const llmResponse = JSON.parse(completion.content);
        
        if (!llmResponse || typeof llmResponse !== 'object' || !Array.isArray(llmResponse.frames) || llmResponse.frames.length === 0) {
            throw new Error("AI did not return a valid object with a frames array.");
        }

        const llmFrames = llmResponse.frames;
        const animationTitle = llmResponse.title || "Untitled";
        document.getElementById('animation-title').value = animationTitle;

        animationFrames = llmFrames.map(frame => {
            const influences = new Float32Array(hasShapeKeys ? meshWithMorphs.morphTargetInfluences.length : 0).fill(0);
            let headYaw = 0;
            let headPitch = 0;
            const boneRotations = {};

            for (const key in frame) {
                if (hasShapeKeys && meshWithMorphs.morphTargetDictionary.hasOwnProperty(key)) {
                    const index = meshWithMorphs.morphTargetDictionary[key];
                    const value = Math.max(0, Math.min(1.0, parseFloat(frame[key])));
                    if (!isNaN(value)) {
                        influences[index] = value;
                    }
                } else if (key === 'headYaw') {
                    const value = parseFloat(frame[key]);
                    if (!isNaN(value)) headYaw = Math.max(-0.5, Math.min(0.5, value));
                } else if (key === 'headPitch') {
                    const value = parseFloat(frame[key]);
                    if (!isNaN(value)) headPitch = Math.max(-0.3, Math.min(0.3, value));
                } else if (key === 'boneRotations' && hasBones && typeof frame.boneRotations === 'object') {
                    for (const boneName in frame.boneRotations) {
                        if (bonesByName.hasOwnProperty(boneName)) {
                            const rot = frame.boneRotations[boneName];
                            // Negate the rotation values from the AI to flip the animation.
                            boneRotations[boneName] = {
                                x: -(parseFloat(rot.x) || 0),
                                y: -(parseFloat(rot.y) || 0),
                                z: -(parseFloat(rot.z) || 0)
                            };
                        }
                    }
                }
            }
            return { influences, headYaw, headPitch, boneRotations };
        });
        
        animationDuration = Math.max(1, frameCount) / 30.0; // Animation speed based on 30fps
        animationProgress = 0;
        isAnimating = true;

        status.textContent = "Playing animation...";
        document.getElementById('save-animation').disabled = false;
    } catch (error) {
        console.error("LLM Error:", error);
        status.textContent = "Sorry, I couldn't generate that animation.";
    } finally {
        button.disabled = false;
    }
}