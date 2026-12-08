# Animation effects licensing

The new JavaScript and Python implementations are original code written for this project under its existing MIT license. No Drift Studio source, shader text, assets or third-party bundled JavaScript were copied. The design uses the general technique of two phase-offset texture samples, crossfading and masks. Reference: https://github.com/dougalder/drift-studio (not bundled).

New runtime dependencies installed separately by pip:
- NumPy 2.2.6: BSD-3-Clause, https://github.com/numpy/numpy/blob/v2.2.6/LICENSE.txt
- opencv-python-headless 4.12.0.88: packaging scripts MIT; OpenCV 4.x Apache-2.0; wheels may contain additional third-party components. https://github.com/opencv/opencv-python and https://github.com/opencv/opencv/blob/4.12.0/LICENSE

Keep the license and notice files distributed with the dependencies if redistributing installed wheels or a bundled executable. This patch does not include those binaries. Existing dependencies and project LICENSE remain unchanged.
