#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(all(windows, not(test)))]
mod acp_job;
mod agents;
mod collaboration;
mod generation;
mod live;
mod pictures;
mod routes;
mod inference_usage;
mod workbuddy;

fn main() {
    workbuddy::run();
}
