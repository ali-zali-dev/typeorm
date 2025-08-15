import { expect } from "chai"
import "reflect-metadata"
import { DataSource } from "../../../../src"
import {
    closeTestingConnections,
    createTestingConnections,
    reloadTestingDatabases,
} from "../../../utils/test-utils"
import { Game } from "./entity/Game"
import { Category } from "./entity/Category"

describe("cascade upsert functionality", () => {
    let connections: DataSource[]

    before(
        async () =>
            (connections = await createTestingConnections({
                entities: [Game, Category],
                schemaCreate: true,
                dropSchema: true,
            })),
    )

    beforeEach(() => reloadTestingDatabases(connections))
    after(() => closeTestingConnections(connections))

    it("should not create duplicate entities when using cascade upsert with many-to-many relations", () =>
        Promise.all(
            connections.map(async (connection) => {
                const gameRepository = connection.getRepository(Game)
                const categoryRepository = connection.getRepository(Category)

                // This is the exact scenario from GitHub issue #7395
                const games = [
                    {
                        id: 1,
                        name: "Game 1",
                        categories: [
                            { id: 1, name: "Category 1" },
                            { id: 2, name: "Category 2" },
                        ],
                    },
                    {
                        id: 2,
                        name: "Game 2",
                        categories: [
                            { id: 1, name: "Category 1" }, // This should NOT cause duplicate key error
                        ],
                    },
                ]

                // Save games with upsert cascade - should work without errors
                for (const gameData of games) {
                    const game = new Game()
                    game.id = gameData.id
                    game.name = gameData.name
                    game.categories = gameData.categories.map((cat) => {
                        const category = new Category()
                        category.id = cat.id
                        category.name = cat.name
                        return category
                    })

                    await gameRepository.save(game)
                }

                // Verify that only 2 unique categories exist (not 3)
                const categoryCount = await categoryRepository.count()
                expect(categoryCount).to.equal(2)

                // Verify that both games exist
                const gameCount = await gameRepository.count()
                expect(gameCount).to.equal(2)

                // Verify that Category 1 is shared between both games
                const category1 = await categoryRepository.findOne({
                    where: { id: 1 },
                    relations: { games: true },
                })
                expect(category1).to.not.be.null
                expect(category1!.games).to.have.length(2)
                expect(category1!.games.map((g) => g.id).sort()).to.deep.equal([
                    1, 2,
                ])

                // Verify that Category 2 is only linked to Game 1
                const category2 = await categoryRepository.findOne({
                    where: { id: 2 },
                    relations: { games: true },
                })
                expect(category2).to.not.be.null
                expect(category2!.games).to.have.length(1)
                expect(category2!.games[0].id).to.equal(1)
            }),
        ))

    it("should update existing entities when using cascade upsert", () =>
        Promise.all(
            connections.map(async (connection) => {
                const gameRepository = connection.getRepository(Game)
                const categoryRepository = connection.getRepository(Category)

                // First, create a game with a category
                const game1 = new Game()
                game1.id = 1
                game1.name = "Game 1"
                game1.categories = [
                    {
                        id: 1,
                        name: "Original Category Name",
                    } as Category,
                ]

                await gameRepository.save(game1)

                // Now create another game that references the same category but with updated name
                const game2 = new Game()
                game2.id = 2
                game2.name = "Game 2"
                game2.categories = [
                    {
                        id: 1,
                        name: "Updated Category Name",
                    } as Category,
                ]

                await gameRepository.save(game2)

                // Verify that the category was updated, not duplicated
                const categoryCount = await categoryRepository.count()
                expect(categoryCount).to.equal(1)

                const category = await categoryRepository.findOne({
                    where: { id: 1 },
                })
                expect(category!.name).to.equal("Updated Category Name")
            }),
        ))

    it("should handle mixed new and existing entities in upsert cascade", () =>
        Promise.all(
            connections.map(async (connection) => {
                const gameRepository = connection.getRepository(Game)
                const categoryRepository = connection.getRepository(Category)

                // Create initial data
                const initialCategory = new Category()
                initialCategory.id = 1
                initialCategory.name = "Existing Category"
                await categoryRepository.save(initialCategory)

                // Now create a game that mixes existing and new categories
                const game = new Game()
                game.id = 1
                game.name = "Test Game"
                game.categories = [
                    { id: 1, name: "Existing Category" } as Category, // Should use existing
                    { id: 2, name: "New Category" } as Category, // Should create new
                ]

                await gameRepository.save(game)

                // Verify correct behavior
                const categoryCount = await categoryRepository.count()
                expect(categoryCount).to.equal(2)

                const existingCategory = await categoryRepository.findOne({
                    where: { id: 1 },
                })
                const newCategory = await categoryRepository.findOne({
                    where: { id: 2 },
                })

                expect(existingCategory).to.not.be.null
                expect(newCategory).to.not.be.null
                expect(existingCategory!.name).to.equal("Existing Category")
                expect(newCategory!.name).to.equal("New Category")
            }),
        ))
})
