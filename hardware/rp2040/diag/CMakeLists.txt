# Display diagnostic for the stage 1 breadboard (Pico 2).  export PICO_SDK_PATH=...; cmake -B build -DPICO_BOARD=pico2 && cmake --build build
cmake_minimum_required(VERSION 3.13)
include($ENV{PICO_SDK_PATH}/external/pico_sdk_import.cmake)
project(vly1_diag C CXX ASM)
pico_sdk_init()
add_executable(vly1_diag diag.c)
target_link_libraries(vly1_diag pico_stdlib)
pico_add_extra_outputs(vly1_diag)
