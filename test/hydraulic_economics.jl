using Test, EnergyDispatch, JSON3, CSV

@testset "Deferred inflow in a hydraulic base" begin
    document = JSON3.read(read(joinpath(@__DIR__, "../tests/fixtures/reg002_hydraulic.json"), String), Dict{String,Any})
    push!(document["hydraulic_network"]["required_time_series"], Dict(
        "entity_type" => "hydraulic_node", "entity_id" => "reservoir",
        "signal_key" => "natural_inflow_m3s", "binding_status" => "required"))
    for period in document["time_series"]
        empty!(period["natural_inflow_m3s"])
    end
    validate = EnergyDispatch.validate_hydraulic_v3_system_case_document
    @test validate(document; allow_deferred_inflows=true)["status"] == "ok"
    @test_throws ArgumentError validate(document)
    document["time_series"][1]["natural_inflow_m3s"]["reservoir"] = 0.0
    @test_throws ArgumentError validate(document; allow_deferred_inflows=true)
    empty!(document["time_series"])
    @test validate(document; allow_deferred_inflows=true)["period_count"] == 0
    @test_throws ArgumentError validate(document)
end

@testset "Selected unit flow-power relation determines dispatch" begin
    mktempdir() do dir
        document = JSON3.read(read(joinpath(@__DIR__, "../tests/fixtures/reg002_hydraulic.json"), String), Dict{String,Any})
        unit = only(document["hydraulic_network"]["units"])
        unit["min_flow_m3s"] = unit["max_flow_m3s"] = 20.0
        insert!(unit["curves"]["flow_power"], 2, Dict("flow_m3s" => 20.0, "power_mw" => 7.5))
        path = joinpath(dir, "case.json")
        for (mode, expected) in [(:piecewise, 7.5), (:linear, 10.0)]
            if mode == :linear
                empty!(unit["curves"])
                unit["power_per_flow_mw_per_m3s"] = 0.5
            end
            write(path, JSON3.write(document))
            output = EnergyDispatch.run_system_case(path; output_root=dir)
            @test all(r -> r.total_hydro_power_mw ≈ expected, CSV.File(output.dispatch_path))
            flags = JSON3.read(read(output.model_metadata_path, String))["active_constraint_flags"]
            @test flags["hydraulic_unit_linear_flow_power"] == (mode == :linear)
            @test flags["hydraulic_unit_piecewise_flow_power"] == (mode == :piecewise)
        end
    end
end

@testset "Each plant dispatches and earns revenue at its own CMg" begin
    mktempdir() do dir
        document = JSON3.read(read(joinpath(@__DIR__, "../tests/fixtures/reg002_hydraulic.json"), String), Dict{String,Any})
        document["hydraulic_objective"] = "market_value"
        network = document["hydraulic_network"]
        network["nodes"][1]["reservoir"]["initial_storage_hm3"] = 0.144
        second_plant = deepcopy(network["plants"][1])
        second_plant["id"], second_plant["units"] = "plant_b", ["unit_b"]
        second_unit = deepcopy(network["units"][1])
        second_unit["id"], second_unit["plant_id"] = "unit_b", "plant_b"
        push!(network["plants"], second_plant)
        push!(network["units"], second_unit)
        for (period, a, b) in zip(document["time_series"], [10, 100, 20, -5], [200, 5, 10, -10])
            period["plant_price_usd_per_mwh"] = Dict{String,Any}("plant" => a, "plant_b" => b)
        end
        path = joinpath(dir, "case.json")
        write(path, JSON3.write(document))
        output = EnergyDispatch.run_system_case(path; output_root=dir)
        @test output.result.objective_value_usd ≈ 6000.0
        assets = collect(CSV.File(output.asset_dispatch_path))
        a = filter(r -> r.asset_id == "unit", assets)
        b = filter(r -> r.asset_id == "unit_b", assets)
        @test sum(r.hydro_power_mw for r in a) ≈ 0 atol=1e-6
        @test [r.hydro_power_mw for r in b] ≈ [30, 0, 0, 0] atol=1e-6
        @test [r.price_usd_per_mwh for r in a] == [10, 100, 20, -5]
        @test sum(r.hydro_revenue_usd for r in b) ≈ 6000.0
        @test sum(r.hydro_revenue_usd for r in CSV.File(output.dispatch_path)) ≈ 6000.0
        for invalid in (nothing, NaN, Inf)
            broken = deepcopy(document)
            broken["time_series"][1]["plant_price_usd_per_mwh"]["plant_b"] = invalid
            @test_throws ArgumentError EnergyDispatch.validate_hydraulic_v3_system_case_document(broken)
        end
        delete!(document["time_series"][1]["plant_price_usd_per_mwh"], "plant_b")
        @test_throws ArgumentError EnergyDispatch.validate_hydraulic_v3_system_case_document(document)
    end
end

@testset "Hydraulic generation follows CMg with limited water" begin
    mktempdir() do dir
        document = JSON3.read(read(joinpath(@__DIR__, "../tests/fixtures/reg002_hydraulic.json"), String), Dict{String,Any})
        document["hydraulic_objective"] = "market_value"
        # 0.144 hm3 can supply the 40 m3/s, 30 MW turbine for exactly one hour.
        document["hydraulic_network"]["nodes"][1]["reservoir"]["initial_storage_hm3"] = 0.144
        for (period, price) in zip(document["time_series"], [10.0, 100.0, 20.0, -5.0])
            period["price_usd_per_mwh"] = price
        end
        path = joinpath(dir, "case.json")
        write(path, JSON3.write(document))
        output = EnergyDispatch.run_system_case(path; output_root=dir)
        rows = collect(CSV.File(output.dispatch_path))
        @test [row.total_hydro_power_mw for row in rows] ≈ [0.0, 30.0, 0.0, 0.0] atol=1e-6
        @test output.result.objective_value_usd ≈ 3000.0
        @test [row.price_usd_per_mwh for row in rows] == [10.0, 100.0, 20.0, -5.0]
        @test sum(row.hydro_revenue_usd for row in rows) ≈ 3000.0
        summary = JSON3.read(read(output.summary_path, String), Dict{String,Any})
        @test summary["hydraulic_v3_totals"]["total_revenue_usd"] ≈ 3000.0
    end
end

@testset "Terminal water value trades off revenue and respects final storage constraints" begin
    for (water_value, condition, minimum, expected_revenue, expected_storage) in [
        (0.0, "none", 0.0, 3000.0, 0.0),
        (10000.0, "none", 0.0, 3000.0, 0.0),
        (50000.0, "none", 0.0, 0.0, 0.144),
        (50000.0, "equal_initial", 0.0, 0.0, 0.144),
        (10000.0, "min_terminal", 0.072, 1500.0, 0.072),
    ]
        mktempdir() do dir
            document = JSON3.read(read(joinpath(@__DIR__, "../tests/fixtures/reg002_hydraulic.json"), String), Dict{String,Any})
            document["hydraulic_objective"] = "market_value"
            document["solver"]["options"]["mip_rel_gap"] = 0.01
            params = document["hydraulic_network"]["nodes"][1]["reservoir"]
            params["initial_storage_hm3"] = 0.144
            params["terminal_water_value_usd_per_hm3"] = water_value
            params["terminal_condition"] = condition
            params["terminal_storage_min_hm3"] = minimum
            for (period, price) in zip(document["time_series"], [10.0, 100.0, 20.0, -5.0])
                period["price_usd_per_mwh"] = price
            end
            path = joinpath(dir, "case.json")
            write(path, JSON3.write(document))
            output = EnergyDispatch.run_system_case(path; output_root=dir)
            summary = JSON3.read(read(output.summary_path, String), Dict{String,Any})
            totals = summary["hydraulic_v3_totals"]
            @test totals["total_revenue_usd"] ≈ expected_revenue atol=1e-6
            @test totals["final_storage_hm3"] ≈ expected_storage atol=1e-8
            @test totals["terminal_water_value_usd"] ≈ water_value * expected_storage atol=1e-6
            @test output.result.objective_value_usd ≈ expected_revenue + water_value * expected_storage atol=1e-6
            rows = collect(CSV.File(output.dispatch_path))
            @test all(row.total_hydro_terminal_water_value_usd == 0 for row in rows[1:end-1])
            @test rows[end].total_hydro_terminal_water_value_usd ≈ water_value * expected_storage atol=1e-6
        end
    end
end

@testset "Hydraulic MIP uses the configured relative stopping gap" begin
    mktempdir() do dir
        document = JSON3.read(read(joinpath(@__DIR__, "../tests/fixtures/reg002_hydraulic.json"), String), Dict{String,Any})
        document["hydraulic_objective"] = "market_value"
        document["solver"]["options"]["mip_rel_gap"] = 0.01
        document["hydraulic_network"]["nodes"][1]["reservoir"]["initial_storage_hm3"] = 0.144
        # A nonconvex power curve requires the mixed-integer formulation.
        insert!(document["hydraulic_network"]["units"][1]["curves"]["flow_power"], 2,
                Dict("flow_m3s" => 20.0, "power_mw" => 10.0))
        for (period, price) in zip(document["time_series"], [10.0, 100.0, 20.0, -5.0])
            period["price_usd_per_mwh"] = price
        end
        path = joinpath(dir, "case.json")
        write(path, JSON3.write(document))
        solver_log_path = joinpath(dir, "solver.log")
        output = EnergyDispatch.run_system_case(path; output_root=dir, solver_log_path)
        @test output.result.objective_value_usd ≈ 3000.0
        @test occursin(r"Gap[^\n]*tolerance[^\n]*1%", read(solver_log_path, String))
    end
end
